/* Names, pointers, station signs and flying leaves, drawn crisply on a second canvas over the scene.
   Over the whole forest a name never sits on the land: only its pointer crosses to the town, or to its station when it
   has one. Its place is a spot on the ground beside the land, so it goes with the map as that is moved, and off the land
   still; one that would leave the screen waits at its edge while any of its town is in sight. With a mouse a name comes
   when its town is pointed at. Where nothing can be pointed at (`always`) they all stay, and one with no clean place is
   left out. */
import { RED, ORANGE, BLUE, RAIL_BLUE, DEPTH } from './constants.js';
import { S } from './settings.js';
import { clamp, cnv, lerp, rnd, smooth, trace } from './util.js';
import { toLondon } from './ends.js';
import { HALF, HIGH, POKES, WIDTHS } from './london.js';

/* how far London keeps from the land, in pixels: the land is looked at in squares of 4, so it is between this and 8 more */
const CLEAR = 10;

const LIGHT = {
  pill: '#fffefa',
  edge: 'rgba(47,107,57,.55)',
  ink: '#1d2f20',
  hot: '#1f4a28',
  hotInk: '#fffefa',
  halo: 'rgba(255,255,255,.95)',
  line: '#24402a',
  shadow: 'rgba(25,40,25,.28)',
};
/* the app's own dark label colours (MP in js/renderer.js) */
const DARK = {
  pill: '#181d23',
  edge: 'rgba(226,188,84,.6)',
  ink: '#f7efd2',
  hot: '#e2bc54',
  hotInk: '#181d23',
  halo: 'rgba(9,12,16,.85)',
  line: '#f7efd2',
  shadow: 'rgba(0,0,0,.5)',
};

/* how many more orders to try where every name has to have a place */
const ORDERS = 8;
/* what it costs to leave one out */
const OUT = 1e7;

export const font = (size, weight = 700) => `${weight} ${size}px "Roboto Slab",Georgia,serif`;
export const inside = (x, y, b) => x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3];

export function names({ g, W, london = null, cam, probe, aim, pr, ground, to, view, off, size, free, taken, perch, sees, phone, always, calm, dark, heightOf, trainNear, pointed, few, first = [], room = () => null, called = () => 1 }) {
  /* Where a name may be, and what it is never over there: all that is clear of the page's own things, or as the page has it itself, { x, y, w, h, keep: [{ x, y, w, h }] } (`room`) */
  const space = () => room() || free();
  const kept = () => [perch(), ...(room()?.keep || [])].filter(Boolean);
  const hit = (a, b, p = 3) => a[0] < b[0] + b[2] + p && a[0] + a[2] + p > b[0] && a[1] < b[1] + b[3] + p && a[1] + a[3] + p > b[1];
  const spot = (t, c) => {
    const p = t.station ? t.station.p : t.c;
    return pr(p[0], 0.3 + (c === cam ? heightOf(t) : 0), p[1], c);
  };
  const crosses = (a, b, c, d) => {
    const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
  };
  const through = (a, b, box) => {
    for (let u = 0.05; u < 1; u += 0.05) if (inside(lerp(a[0], b[0], u), lerp(a[1], b[1], u), box)) return true;
    return false;
  };

  /* The same to the last pixel: whether any of the line from a to b is in the box, or this near it. It is not when both its ends are off the same
     side of the box, or all of the box is on one side of the line */
  const cuts = (a, b, box, near = 2) => {
    const l = box[0] - near;
    const r = box[0] + box[2] + near;
    const t = box[1] - near;
    const e = box[1] + box[3] + near;
    if ((a[0] < l && b[0] < l) || (a[0] > r && b[0] > r) || (a[1] < t && b[1] < t) || (a[1] > e && b[1] > e)) return false;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const k = dx * a[1] - dy * a[0];
    const [p, q, u, v] = [dx * t - dy * l - k, dx * t - dy * r - k, dx * e - dy * l - k, dx * e - dy * r - k];
    return !(p > 0 && q > 0 && u > 0 && v > 0) && !(p < 0 && q < 0 && u < 0 && v < 0);
  };

  /* the station badge sits on the end of the name that faces the map, and the pointer leaves from its circle */
  const badgeR = () => (phone() ? 9.5 : 12);
  const wing = () => badgeR() * 1.23;
  const side = (b, at) => (at[0] > b[0] + b[2] / 2 ? 1 : -1);
  const hub = (b, at) => [side(b, at) > 0 ? b[0] + b[2] - wing() : b[0] + wing(), b[1] + b[3] / 2];
  const rim = (b, at) => {
    const r = Math.min(15, b[3] / 2);
    return [clamp(at[0], b[0] + r, b[0] + b[2] - r), clamp(at[1], b[1] + r, b[1] + b[3] - r)];
  };
  const tip = (b, at, t) => (t.station ? hub(b, at) : rim(b, at));

  /* ---------- choosing a place for every name ---------- */
  /* what is drawn for each town: `base` is the spot on the ground its middle keeps to, and `next` one it is to go to */
  const tags = W.towns.map((t) => ({ t, base: null, next: null, left: true, w: 0, h: 0, fs: 0, lines: [], shown: 0, big: 1, hot: 0, top: 0, x: 0, y: 0, at: [0, 0], near: 0, on: false }));
  const byNear = [...tags];
  /* the places already worked out, by view */
  const known = new Map();
  let laid = '';
  /* how far off that is seen from */
  let from = 1;
  let hits = [];
  let work = null;
  let working = '';
  /* It is a long sum, so it is done a little at a time, ready for when it is wanted. True when every name has its place */
  function arrange(ms) {
    const { w, h } = size();
    const area = space();
    const birds = kept();
    const key = `${w},${h},${area.x},${area.y},${area.w},${area.h},${birds.map((b) => [b.x, b.y, b.w, b.h].map(Math.round))},${Math.round(to.dist)},${Math.round(to.yaw * 10)},${Math.round(to.pitch * 20)},${Math.round(to.x)},${Math.round(to.z)}`;
    if (key === laid) return true;
    if (!known.has(key)) {
      if (key !== working) {
        working = key;
        work = beside(w, h, area, birds);
      }
      const until = performance.now() + ms;
      let step = work.next();
      while (!step.done) {
        if (performance.now() >= until) return false;
        step = work.next();
      }
      if (known.size > 5) known.delete(known.keys().next().value);
      known.set(key, step.value);
      work = null;
      working = '';
    }
    laid = key;
    from = to.dist;
    const list = known.get(key);
    stands = list.london;
    for (const q of tags) {
      const it = list.find((i) => i.t === q.t);
      q.left = !it.box;
      q.next = it.base;
      Object.assign(q, { w: it.w, h: it.h, fs: it.fs, lines: it.lines });
    }
    return true;
  }
  /* how many dots of a painting on a quarter-size grid lie in a box of the screen, from running totals */
  function totals(x, mw, mh, Q) {
    const d = x.getImageData(0, 0, mw, mh).data;
    const sum = new Int32Array((mw + 1) * (mh + 1));
    for (let j = 0; j < mh; j++) {
      let row = 0;
      for (let i = 0; i < mw; i++) {
        row += d[(j * mw + i) * 4 + 3] > 60 ? 1 : 0;
        sum[(j + 1) * (mw + 1) + i + 1] = sum[j * (mw + 1) + i + 1] + row;
      }
    }
    return (b) => {
      const l = clamp(Math.floor(b[0] / Q), 0, mw);
      const r = clamp(Math.ceil((b[0] + b[2]) / Q), 0, mw);
      const t = clamp(Math.floor(b[1] / Q), 0, mh);
      const e = clamp(Math.ceil((b[1] + b[3]) / Q), 0, mh);
      return sum[e * (mw + 1) + r] - sum[t * (mw + 1) + r] - sum[e * (mw + 1) + l] + sum[t * (mw + 1) + l];
    };
  }
  /* London's foot on the ground and how wide it is, or nothing where there is no room for it */
  let stands = null;
  const [end, back] = toLondon(W) || [];
  /* London takes its place beside the land first, and the names go round it. Where one of them then has none, or two pointers cross, it is
     tried smaller, and in the end left out */
  function* beside(w, h, area, birds) {
    const widths = end ? WIDTHS[phone() ? 'phone' : 'wide'] : [];
    /* and where no size of it will do, the smallest is tried a third of itself to either side of the line, which still runs into it */
    const least = widths.at(-1);
    for (const [width, side] of [...widths.map((v) => [v, 0]), ...(least ? [[least, -1], [least, 1]] : [])]) {
      const list = yield* places(w, h, area, birds, width, (side * HALF * 2 * width) / 3);
      if (list.london) return list;
    }
    return yield* places(w, h, area, birds);
  }
  function* places(w, h, area, birds, width, aside) {
    const boxes = birds.map((o) => [o.x, o.y, o.w, o.h]);
    aim(probe, to);
    /* what the land, the lines and the buildings cover, on a quarter-size grid with running totals */
    const Q = 4;
    const mw = Math.ceil(w / Q);
    const mh = Math.ceil(h / Q);
    const x = cnv(mw, mh).getContext('2d', { willReadFrequently: true });
    x.setTransform(1 / Q, 0, 0, 1 / Q, 0, 0);
    for (const t of W.towns) {
      for (const y of [S.hoverLift * 1.15, 0, -DEPTH]) {
        x.beginPath();
        trace(
          x,
          t.poly.map((p) => pr(p[0], y, p[1], probe)),
        );
        x.fill();
      }
    }
    for (const m of W.marks) {
      const a = pr(m.q[0], 0, m.q[1], probe);
      const b = pr(m.q[0], m.H, m.q[1], probe);
      const hh = (a[1] - b[1]) * S.hoverOne;
      const up = a[1] - pr(m.q[0], S.hoverLift, m.q[1], probe)[1];
      x.fillRect(a[0] - hh * 0.5, a[1] - hh - up, hh, hh);
    }
    /* London may stand where the line to it would run on, past where it has faded: so its own look at the land is without the lines */
    const bare = width ? totals(x, mw, mh, Q) : null;
    yield;
    x.lineWidth = 16;
    for (const r of W.routes) {
      x.beginPath();
      r.p.forEach((p, i) => {
        const q = pr(p[0], 0, p[1], probe);
        i ? x.lineTo(...q) : x.moveTo(...q);
      });
      x.stroke();
    }
    yield;
    const covered = totals(x, mw, mh, Q);
    yield;
    const every = always();
    /* there is little room beside the land */
    const narrow = phone() || (every && area.w < 560);
    const gap = every ? (narrow ? 6 : 12) : phone() ? 10 : 30;
    const onLand = (b) => {
      const n = covered([b[0] - gap, b[1] - gap, b[2] + gap * 2, b[3] + gap * 2]);
      return n ? 1e5 + n * 14 : 0;
    };

    const fs = phone() ? 12 : area.w < 560 ? 13 : 15;
    /* at the bottom edge of the clear part, where the line would reach it going straight on as seen, with only its upper part showing. None
       where the line does not go down the screen */
    let seat = null;
    if (width) {
      const e = pr(end[0], 0, end[1], probe);
      const q = pr(back[0], 0, back[1], probe);
      const long = Math.hypot(e[0] - q[0], e[1] - q[1]) || 1;
      const [ux, uy] = [(e[0] - q[0]) / long, (e[1] - q[1]) / long];
      const [bw, bh, foot] = [2 * HALF * width, POKES * HIGH * width, area.y + area.h + (1 - POKES) * HIGH * width];
      const top = area.y + area.h - bh;
      const x = e[0] + (ux / uy) * (top + bh / 2 - e[1]) + aside;
      const b = [x - bw / 2, top, bw, bh];
      const fits = uy > 0.3 && b[0] >= area.x && b[0] + bw <= area.x + area.w && top >= area.y && top >= e[1];
      if (fits && !bare([b[0] - CLEAR, b[1] - CLEAR, bw + CLEAR * 2, bh + CLEAR]) && !boxes.some((o) => hit(b, o, 4))) seat = { x, y: foot, width, box: b };
      if (!seat) return {};
    }
    const fixed = [...boxes, ...(seat ? [seat.box] : [])];
    const all = W.towns.map((t) => {
      g.font = font(fs);
      const lines = narrow && t.name.length > 11 ? t.name.split(' ') : [t.name];
      const tw = Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width)) + (t.station ? wing() * 2 + (narrow ? 14 : 18) : 20));
      const th = Math.max(t.station ? Math.ceil(badgeR() * 2 + 3) : 0, Math.ceil(lines.length * fs * 1.2 + 11));
      return { t, fs, lines, w: tw, h: th, at: spot(t, probe) };
    });
    const rail = W.routes.filter((r) => r.trains).flatMap((r) => r.up.filter((_, i) => i % 2 === 0).map((p) => pr(p[0], 0, p[1], probe)));
    const along = (e, a) => {
      let n = 0;
      for (let u = 0.12; u < 1; u += 0.11) {
        const px = lerp(a[0], e[0], u);
        const py = lerp(a[1], e[1], u);
        if (rail.some((p) => Math.abs(p[0] - px) < 6 && Math.abs(p[1] - py) < 6)) n++;
      }
      return n * (every ? 45 : 14);
    };

    /* a pointer goes round the buildings, and round the marker for You when it can */
    const stand = W.marks.map((m) => {
      const a = pr(m.q[0], 0, m.q[1], probe);
      const high = a[1] - pr(m.q[0], m.H, m.q[1], probe)[1];
      return [a[0] - high * 0.3, a[1] - high * 0.9, high * 0.6, high * 0.9];
    });
    /* never through London */
    const past = (e, a) =>
      (seat && cuts(e, a, seat.box, 1) ? 1e6 : 0) +
      (every ? 60 * stand.filter((b) => through(e, a, b)).length + 200 * fixed.filter((b) => through(e, a, b)).length : 0);

    /* Place the names in several orders, each as near its town as it can get, and keep the best set. Where all of them
       stay, a long pointer over the land counts for more, and there are more orders to choose from */
    const cx = all.reduce((s, i) => s + i.at[0], 0) / all.length;
    const cy = all.reduce((s, i) => s + i.at[1], 0) / all.length;
    const out = (i) => Math.hypot(i.at[0] - cx, i.at[1] - cy);
    const orders = [
      (i) => -out(i),
      (i) => i.at[1],
      (i) => -i.at[1],
      (i) => i.at[0],
      (i) => -i.at[0],
      ...(every ? Array.from({ length: ORDERS }, (_, n) => (i) => rnd(n + 3, i.t.i * 7 + 1)) : []),
    ];
    const reach = (d) => (every ? d + (d * d) / 70 : d);
    /* the most a place may cost where a name with none better is left out: a pointer as long as this share of how far the towns are apart */
    const most = few && reach(few * (Math.max(...all.map((i) => i.at[1])) - Math.min(...all.map((i) => i.at[1])))) + 60;
    const step = phone() ? 6 : 12;
    /* every place each name could have by itself, the best first */
    for (const it of all) {
      it.could = [];
      for (let y = area.y; y <= area.y + area.h - it.h; y += step) {
        for (let i = 0; i <= Math.ceil((area.w - it.w) / step); i++) {
          /* the last of them is right up against the edge */
          const px = Math.min(area.x + i * step, area.x + area.w - it.w);
          const b = [px, y, it.w, it.h];
          const wet = onLand(b);
          if ((every && wet) || fixed.some((o) => hit(b, o, 4))) continue;
          const e = tip(b, it.at, it.t);
          let cost = reach(Math.hypot(e[0] - it.at[0], e[1] - it.at[1])) + wet + Math.abs(y + it.h / 2 - it.at[1]) * 0.5;
          for (const o of all) if (o !== it && inside(...o.at, [px - 6, y - 6, it.w + 12, it.h + 12])) cost += 900;
          it.could.push({ box: b, e, cost });
        }
      }
      it.could.sort((a, b) => a.cost - b.cost);
      yield;
    }
    /* what no place may cost. One that is always to be there (`first`) may be as far off as it takes */
    const needed = (it) => first.includes(it.t.slug);
    const dearest = (it) => (!every ? Infinity : needed(it) ? 1e6 : most || 1e6);
    /* the best place for one of them, with these already in theirs */
    const pickFor = (it, done) => {
      let pick = null;
      const dear = dearest(it);
      for (const c of it.could) {
        if (pick && c.cost >= pick.cost) break;
        if (done.some((o) => hit(c.box, o.box, 6))) continue;
        /* what takes longest to find out comes last, and only while this could still be the best of them */
        let cost = c.cost + (c.over || 0);
        for (const o of done) {
          if (crosses(c.e, it.at, o.e, o.at)) cost += every ? 3000 : 400;
          if (cuts(c.e, it.at, o.box, 0) || cuts(o.e, o.at, c.box, 0)) cost += every ? 1e6 : 600;
          if (cost >= (pick ? pick.cost : dear)) break;
        }
        if (cost >= (pick ? pick.cost : dear)) continue;
        if (c.over === undefined) cost += c.over = along(c.e, it.at) + past(c.e, it.at);
        if (cost < (pick ? pick.cost : dear)) pick = { box: c.box, e: c.e, cost, own: c.cost + c.over };
      }
      return pick;
    };
    const lay = (list, done = []) => {
      for (const it of list) {
        const pick = pickFor(it, done);
        if (pick) done.push({ ...it, ...pick });
        else if (!every) done.push({ ...it, box: [area.x, area.y + done.length * 40, it.w, it.h], e: [area.x, area.y], cost: 1e7 });
      }
      return done;
    };
    /* What a whole set costs. One left out is worse than anything, unless only those with a good one are wanted (`few`), and not even then where it is one of `first` */
    const worth = (done) => {
      let total = all.reduce((n, it) => n + (done.some((o) => o.t === it.t) ? 0 : needed(it) ? OUT : most || OUT), 0);
      for (const a of done) {
        total += a.own ?? 1e7;
        for (const b of done) if (b !== a && crosses(a.e, a.at, b.e, b.at)) total += every ? 1500 : 200;
      }
      return total;
    };
    let best = null;
    const keep = (done) => {
      const total = worth(done);
      if (best && total >= best.total - 0.01) return false;
      best = { total, done };
      return true;
    };
    for (const order of orders) {
      keep(lay([...all].sort((a, b) => order(a) - order(b))));
      yield;
    }
    /* and then two at a time are taken out of the best set and put back, the one first or the other, for as long as that helps */
    const again = (...few) => {
      const rest = best.done.filter((o) => !few.some((i) => i.t === o.t));
      return keep(lay([...few, ...all.filter((o) => !few.includes(o) && !rest.some((r) => r.t === o.t))], rest));
    };
    /* one of them is held in this place while those in its way look for others */
    const hold = (held) => {
      const clear = (o) => !hit(held.box, o.box, 6) && !cuts(o.e, o.at, held.box) && !cuts(held.e, held.at, o.box) && !crosses(held.e, held.at, o.e, o.at);
      const rest = best.done.filter((o) => o.t !== held.t && clear(o));
      const few = all.filter((o) => o.t !== held.t && !rest.some((r) => r.t === o.t));
      const sets = [few, [...few].reverse()].map((list) => lay(list, [held, ...rest]));
      return sets.filter(keep).length > 0;
    };
    const crossed = (a, b) => {
      const [p, q] = [a, b].map((i) => best.done.find((o) => o.t === i.t));
      return !!p && !!q && a !== b && crosses(p.e, p.at, q.e, q.at);
    };
    for (let better = every, n = 0; better && n < 6; n++) {
      better = false;
      for (const a of all) {
        for (const b of all) if (a !== b && again(a, b)) better = true;
        yield;
      }
      if (better) continue;
      /* The three that are furthest from as good a place as they could have are put in better ones, one after another, and those in the way there look
         for others */
      const loss = (o) => o.own - o.could[0].cost + (best.done.some((i) => i.t !== o.t && crosses(o.e, o.at, i.e, i.at)) ? 3000 : 0);
      for (const { t, own } of [...best.done].sort((a, b) => loss(b) - loss(a)).slice(0, 3)) {
        const it = all.find((o) => o.t === t);
        const tried = [];
        for (const c of it.could) {
          if (tried.length === 16 || (c.cost >= own && !best.done.some((o) => o.t === t && loss(o) >= 3000))) break;
          if (tried.some((o) => Math.abs(o.box[0] - c.box[0]) + Math.abs(o.box[1] - c.box[1]) < 24)) continue;
          tried.push(c);
          c.over ??= along(c.e, it.at) + past(c.e, it.at);
          if (hold({ ...it, box: c.box, e: c.e, own: c.cost + c.over })) better = true;
          yield;
        }
      }
      if (better) continue;
      /* Where two pointers still cross, a third name may stand in the only place that would undo it: it is taken out with them */
      for (const a of all)
        for (const b of all)
          for (const c of all) {
            if (c === a || c === b || !crossed(a, b)) continue;
            for (const few of [[a, b, c], [a, c, b], [c, a, b]]) if (again(...few)) better = true;
            yield;
          }
    }
    /* the spot on the ground under the middle of each. One with no clean place gets one just over its town, for when that is
       seen from nearer */
    aim(probe, to);
    const list = all.map((it) => {
      const { box } = best.done.find((o) => o.t === it.t) || {};
      const [x, y] = box ? [box[0] + it.w / 2, box[1] + it.h / 2] : [it.at[0], it.at[1] - 34];
      return { t: it.t, fs: it.fs, lines: it.lines, w: it.w, h: it.h, box, base: ground(x, y, probe) };
    });
    /* with a mouse one name shows at a time, so how long their pointers are and whether two cross is not London's matter */
    const clean =
      !!seat &&
      best.done.length === all.length &&
      best.done.every(
        (a, i) =>
          !cuts(a.e, a.at, seat.box, 1) &&
          !hit(a.box, seat.box, 0) &&
          (!every || (Math.hypot(a.e[0] - a.at[0], a.e[1] - a.at[1]) < 205 && !best.done.slice(i + 1).some((b) => crosses(a.e, a.at, b.e, b.at)))),
      );
    return Object.assign(list, { london: clean ? { base: ground(seat.x, seat.y, probe), width, dist: to.dist } : null });
  }

  /* ---------- where they are now ---------- */
  const GAP = 5;
  /* how far apart two have to be, up or down: over 0 when they touch */
  const press = (a, x, y, w, h) => (Math.abs(a.x + a.w / 2 - x - w / 2) < (a.w + w) / 2 + GAP ? (a.h + h) / 2 + GAP - Math.abs(a.y + a.h / 2 - y - h / 2) : 0);
  function where(framed, loose, tilted) {
    const { h } = size();
    const area = space();
    const px = h / (2 * view.dist * Math.tan((cam.fov * Math.PI) / 360));
    const [mx, my] = [area.x + area.w / 2, area.y + area.h / 2];
    const held = taken();
    const birds = kept();
    /* All of the forest is in view, but from further off or nearer than the names have their places for, as when the panel is
       pulled up: there, or pushed in by an edge, one could be over the land. It goes until it has its new place */
    const moved = Math.abs(Math.log(view.dist / from)) > 0.04;
    for (const q of tags) {
      if (!q.base) continue;
      const p = pr(q.base[0], 0, q.base[1]);
      q.x = p[0] - q.w / 2;
      q.y = p[1] - q.h / 2;
      const [x, y] = [q.x, q.y];
      if (!loose) {
        q.x = clamp(q.x, area.x, area.x + area.w - q.w);
        q.y = clamp(q.y, area.y, area.y + area.h - q.h);
      }
      q.at = spot(q.t, cam);
      const c = pr(q.t.c[0], heightOf(q.t), q.t.c[1]);
      const r = q.t.reach * px;
      q.on = sees(q.t);
      q.near = Math.hypot(c[0] - mx, c[1] - my) - r * 0.5;
      if (framed ? q.left || moved || (!tilted && Math.abs(q.x - x) + Math.abs(q.y - y) > 4) : (few && q.left) || view.dist > to.dist * 1.5) q.on = false;
    }
    if (loose) return;
    /* two that meet at the edge of the screen make room for each other, and one that still has none goes */
    for (let n = 0; n < 4; n++)
      for (const a of tags) {
        if (!a.on || !a.base) continue;
        if (held && press(a, held.x, held.y, held.w, held.h) > 0) a.y = held.y + held.h + GAP;
        for (const bird of birds) if (press(a, bird.x, bird.y, bird.w, bird.h) > 0) a.y = bird.y - a.h - GAP;
        for (const b of tags) {
          if (b === a || !b.on || !b.base) continue;
          const much = press(a, b.x, b.y, b.w, b.h);
          if (much <= 0) continue;
          const way = a.y + a.h / 2 < b.y + b.h / 2 || (a.y === b.y && a.t.i < b.t.i) ? -1 : 1;
          a.y = clamp(a.y + (way * much) / 2, area.y, area.y + area.h - a.h);
          b.y = clamp(b.y - (way * much) / 2, area.y, area.y + area.h - b.h);
        }
      }
    byNear.sort((a, b) => a.near - b.near);
    byNear.forEach((a, i) => {
      if (!a.on || !a.base) return;
      for (let j = 0; j < i && a.on; j++) if (byNear[j].on && byNear[j].base && press(a, byNear[j].x, byNear[j].y, byNear[j].w, byNear[j].h) > 1) a.on = false;
      if ((held && press(a, held.x, held.y, held.w, held.h) > 1) || birds.some((bird) => press(a, bird.x, bird.y, bird.w, bird.h) > 1)) a.on = false;
    });
  }

  /* ---------- drawing ---------- */
  /* ring 100 across, 19 thick; bar 123 by 20, all on a thin white keyline */
  function badge(g, fine, x, y, R, central) {
    const t = R * 0.38;
    const bw = R * 2.46;
    const bh = R * 0.42;
    const k = Math.max(1, R * 0.15);
    g.save();
    g.shadowColor = 'rgba(20,35,20,.35)';
    g.shadowBlur = 5 * fine;
    g.shadowOffsetY = 1.5 * fine;
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(x, y, R + k, 0, 7);
    g.roundRect(x - bw / 2 - k, y - bh / 2 - k, bw + k * 2, bh + k * 2, k * 0.6);
    g.fill();
    g.restore();
    g.beginPath();
    g.arc(x, y, R - t / 2, 0, 7);
    g.lineWidth = t;
    g.strokeStyle = central ? RED : ORANGE;
    g.stroke();
    g.fillStyle = '#fff';
    g.fillRect(x - R - 0.5, y - bh / 2 - k * 0.55, R * 2 + 1, bh + k * 1.1);
    g.fillStyle = central ? BLUE : RAIL_BLUE;
    g.fillRect(x - bw / 2, y - bh / 2, bw, bh);
  }
  /* a station's dot on the track, shown while its town is pointed at, and never through a passing train */
  const own = new Set(W.towns.map((t) => t.station));
  const wanted = (s) => !!s.town && pointed() === s.town.slug && !(!calm() && !own.has(s) && trainNear(s.p, 3));
  /* true while it is coming or going */
  function dot(s) {
    const want = wanted(s) ? 1 : 0;
    s.a = calm() ? want : lerp(s.a ?? 0, want, part(want ? 0.3 : 0.14));
    if (Math.abs(s.a - want) < 0.02) s.a = want;
    if (!s.a) return false;
    const big = own.has(s);
    const [x, y] = pr(s.p[0], (s.town ? heightOf(s.town) : 0) + 0.3, s.p[1]);
    const r = (big ? 1.5 : 1) * (phone() ? 2.1 : 2.8);
    g.globalAlpha = s.a;
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fillStyle = '#fff';
    g.fill();
    g.lineWidth = r * 0.55;
    g.strokeStyle = s.central ? RED : ORANGE;
    g.stroke();
    g.globalAlpha = 1;
    return s.a !== want;
  }
  /* With a mouse a name goes as it is: its colours, its size and its pointer stay as they had come (`top`, of what is there of
     it), and all of it fades by this much. One that is pointed at again on its way out comes back the same way */
  const going = (q) => (q.a < q.top ? smooth(0.2, 1, q.a / q.top) : 1);
  function pointer(q, P) {
    const { t, at } = q;
    const { w, h } = size();
    /* its town's own point is off the screen, or under a name */
    if (at[0] < -10 || at[0] > w + 10 || at[1] < -10 || at[1] > h + 10) return;
    if (tags.some((o) => (o === q || o.shown > 0.5) && at[0] > o.x - 4 && at[0] < o.x + o.w + 4 && at[1] > o.y - 4 && at[1] < o.y + o.h + 4)) return;
    const far = tip([q.x, q.y, q.w, q.h], at, t);
    g.globalAlpha = Math.min(1, q.top * 2) * going(q);
    g.lineCap = 'round';
    g.strokeStyle = P.halo;
    g.lineWidth = 4.5;
    g.beginPath();
    g.moveTo(lerp(at[0], far[0], q.top), lerp(at[1], far[1], q.top));
    g.lineTo(at[0], at[1]);
    g.stroke();
    g.strokeStyle = P.line;
    g.lineWidth = 1.7;
    g.stroke();
    if (t.station) return;
    g.beginPath();
    g.arc(at[0], at[1], 3.6, 0, 7);
    g.fillStyle = '#fff';
    g.fill();
    g.stroke();
  }
  /* A name is painted once and then only moved about: its text and shadow are too much for every frame of a drag. `sd` is
     the end its sign is on, 1 for the right */
  const EDGE = 16;
  const HOT = 1.16;
  const painted = new Map();
  let paintedFor = '';
  function sprite(q, sd, hot, dpr) {
    const style = `${dark()},${dpr}`;
    if (style !== paintedFor) {
      painted.clear();
      paintedFor = style;
    }
    const key = `${q.t.i},${sd},${hot},${q.w},${q.h},${q.fs}`;
    if (painted.has(key)) return painted.get(key);
    const P = dark() ? DARK : LIGHT;
    const fine = dpr * (hot ? HOT : 1);
    const c = cnv(Math.ceil((q.w + EDGE * 2) * fine), Math.ceil((q.h + EDGE * 2) * fine));
    const s = c.getContext('2d');
    s.setTransform(fine, 0, 0, fine, EDGE * fine, EDGE * fine);
    const { t } = q;
    const hub = t.station && sd < 0 ? wing() : 0;
    s.beginPath();
    s.roundRect(hub, 0, t.station ? q.w - wing() : q.w, q.h, Math.min(15, q.h / 2));
    s.save();
    s.shadowColor = P.shadow;
    s.shadowBlur = 10 * fine;
    s.shadowOffsetY = 3 * fine;
    s.fillStyle = hot ? P.hot : P.pill;
    s.fill();
    s.restore();
    s.strokeStyle = hot ? P.hot : P.edge;
    s.lineWidth = hot ? 2.4 : 1.2;
    s.stroke();
    s.textAlign = 'center';
    s.textBaseline = 'middle';
    s.fillStyle = hot ? P.hotInk : P.ink;
    s.font = font(q.fs);
    let y = (q.h - q.lines.length * q.fs * 1.2) / 2 + q.fs * 0.63;
    for (const l of q.lines) {
      s.fillText(l, q.w / 2 - (t.station ? sd * (wing() + 1) : 0), y);
      y += q.fs * 1.2;
    }
    if (t.station) badge(s, fine, sd > 0 ? q.w - wing() : wing(), q.h / 2, badgeR(), t.station.central);
    painted.set(key, c);
    return c;
  }
  function label(q, dpr) {
    const { t } = q;
    const { w } = size();
    const hot = pointed() === t.slug;
    /* green at once when it is pointed at. Where the names stay it turns back softly */
    if (hot) q.hot = 1;
    else if (always()) q.hot = calm() || q.hot < 0.02 ? 0 : lerp(q.hot, 0, part(0.2));
    if (hot || always()) q.big = calm() ? (hot ? 1.1 : 1) : lerp(q.big, hot ? HOT : 1, part(0.28));
    if (Math.abs(q.big - (hot ? HOT : 1)) < 0.004) q.big = hot ? HOT : 1;
    const half = (q.w * q.big) / 2 + 4;
    const mx = q.big > 1 ? clamp(q.x + q.w / 2, half, w - half) : q.x + q.w / 2;
    const my = q.y + q.h / 2;
    const out = q.big * called(t);
    const [wide, high] = [(q.w + EDGE * 2) * out, (q.h + EDGE * 2) * out];
    const there = smooth(0.35, 0.9, q.top) * going(q);
    for (const green of [false, true]) {
      g.globalAlpha = there * (green ? q.hot : q.hot < 1);
      if (g.globalAlpha) g.drawImage(sprite(q, side([q.x, q.y, q.w, q.h], q.at), green, dpr), mx - wide / 2, my - high / 2, wide, high);
    }
    /* never less than a finger wide or high */
    const [fw, fh] = [Math.max(q.w, always() ? 44 : 0), Math.max(q.h, always() ? 44 : 0)];
    if (q.a > 0.6) hits.push({ t, box: [q.x - (fw - q.w) / 2, q.y - (fh - q.h) / 2, fw, fh] });
  }

  /* one town's name as it is painted over the forest, for the way on to it from the next town (next.js): the canvas, its size and the room
     round it. `sd`: the end its station's sign is on */
  function tag(t, sd, hot, dpr, line = false) {
    const fs = phone() ? 12 : 15;
    g.font = font(fs);
    const lines = !line && phone() && t.name.length > 11 ? t.name.split(' ') : [t.name];
    const w = Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width)) + (t.station ? wing() * 2 + (phone() ? 14 : 18) : 20));
    const h = Math.max(t.station ? Math.ceil(badgeR() * 2 + 3) : 0, Math.ceil(lines.length * fs * 1.2 + 11));
    const painting = sprite({ t, w, h, fs, lines }, sd, hot, dpr);
    const canvas = cnv(painting.width, painting.height);
    canvas.getContext('2d').drawImage(painting, 0, 0);
    return { canvas, w, h, edge: EDGE };
  }

  let leaves = [];
  function burst(m, now, many = S.leaves, high = S.lift) {
    for (let i = 0; i < many; i++) {
      const a = rnd(i, m.x * 999) * Math.PI * 2;
      const v = 4 + rnd(i, 2) * 7;
      leaves.push({
        t0: now,
        life: 1000 + rnd(i, 3) * 700,
        x: m.q[0] + Math.cos(a) * m.v.w * 0.7,
        z: m.q[1] + Math.sin(a) * 0.8,
        y: high + m.H * (0.25 + rnd(i, 4) * 0.35),
        vx: Math.cos(a) * v,
        vz: Math.sin(a) * v * 0.6,
        vy: 7 + rnd(i, 5) * 7,
        r: rnd(i, 6) * 6,
        c: ['#8fae3c', '#c9b43a', '#6f9430', '#d99a35'][i % 4],
      });
    }
  }
  function flying(now) {
    if (!leaves.length) return;
    leaves = leaves.filter((l) => now - l.t0 < l.life);
    const px = size().h / (2 * view.dist * Math.tan((cam.fov * Math.PI) / 360));
    const s = Math.max(px * 0.42, phone() ? 3 : 4.5);
    for (const l of leaves) {
      const t = (now - l.t0) / 1000;
      const p = pr(l.x + l.vx * t + Math.sin(t * 6 + l.r) * 0.35, l.y + l.vy * t - 6.5 * t * t, l.z + l.vz * t);
      g.save();
      g.globalAlpha = 1 - smooth(0.65, 1, (t * 1000) / l.life);
      g.translate(...p);
      g.rotate(l.r + t * 5);
      g.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(t * 7 + l.r)));
      g.fillStyle = l.c;
      g.beginPath();
      g.moveTo(-s, 0);
      g.quadraticCurveTo(0, -s * 0.8, s, 0);
      g.quadraticCurveTo(0, s * 0.8, -s, 0);
      g.fill();
      g.restore();
    }
  }

  /* what was drawn last, so that a canvas with nothing new on it is left alone */
  let drawn = '';
  let lively = false;
  /* a share of the way there in a 60th of a second, as the same share of the time since the last frame */
  let frames = 1;
  let before = 0;
  const part = (share) => 1 - Math.pow(1 - share, frames);
  /* `labels` is how much of them there is, from 0 in a town by itself to 1 over the whole forest. `framed`: that is what
     is being shown, so when it is still every name is given the best place there is. `loose`: on the way into a town or back,
     when they come and go where they are on the ground, whatever the edges of the screen */
  function draw(now, { dpr, labels, moving, framed, loose, far = 0, grown = null, tilted = '' }) {
    frames = clamp(((now - before) * 60) / 1000, 0.25, 6);
    before = now;
    const { w, h } = size();
    const on = labels ? pointed() : null;
    /* nothing moves while this is worked out, and a slow phone has few frames to do it in: a good share of each */
    const ready = labels > 0 && !moving && framed && arrange(10);
    const held = taken();
    const bird = perch();
    /* the town that is pointed at, how high it stands by now and whether a train is where its station's dot goes */
    const town = pointed();
    const under = town ? `${town},${heightOf(W.towns.find((t) => t.slug === town))},${W.stations.reduce((n, s) => n + wanted(s), 0)}` : '';
    const key = `${under},${labels},${ready},${on},${dpr},${w},${h},${dark()},${view.x},${view.z},${view.dist},${view.yaw},${view.pitch},${view.free},${off.x},${off.y},${leaves.length},${held?.x},${held?.w},${bird?.x},${bird?.y},${far},${far && grown},${!!london?.box},${tilted}`;
    const waiting = labels > 0 && framed && (!!on || always()) && !moving && !ready;
    const rocking = !!london?.lively(now);
    if (key === drawn && !lively && !rocking && !leaves.length) {
      lively = waiting;
      return;
    }
    drawn = key;
    lively = waiting;
    const P = dark() ? DARK : LIGHT;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.textBaseline = 'middle';
    hits = [];
    skyline(now, far, grown, framed);
    lively ||= rocking;
    for (const s of W.stations) if (dot(s)) lively = true;
    if (!labels) {
      for (const q of tags) q.shown = q.top = q.hot = 0;
      flying(now);
      return;
    }
    for (const q of tags) {
      if (!q.next) continue;
      /* one that stays put is moved while it cannot be seen, never across the land */
      const [a, b] = q.base && q.shown > 0.02 && always() ? [pr(q.base[0], 0, q.base[1]), pr(q.next[0], 0, q.next[1])] : [];
      if (a && Math.hypot(a[0] - b[0], a[1] - b[1]) > 3) continue;
      q.base = q.next;
      q.next = null;
    }
    where(framed, loose, tilted);
    for (const q of tags) {
      const want = q.on && q.base && !q.next && (always() || on === q.t.slug) && called(q.t) ? 1 : 0;
      q.shown = calm() ? want : lerp(q.shown, want, part(want ? 0.3 : 0.14));
      if (Math.abs(q.shown - want) < 0.01) q.shown = want;
      /* a pointed one has grown to its size; where all of them stay, another has shrunk and turned back */
      const changing = want && on === q.t.slug ? q.big !== HOT : q.shown && (q.big !== 1 || q.hot) && always();
      if (q.shown !== want || q.next || changing) lively ||= !calm() || !!q.next;
      if (called(q.t) !== 1) lively = true;
      q.a = q.shown * labels;
      q.top = always() || q.shown <= 0.02 ? q.a : Math.max(q.top, q.a);
      /* the next time it grows out of its place again */
      if (q.shown <= 0.02) Object.assign(q, { hot: 0, big: always() ? 1 : 0.8 });
    }
    for (const q of tags) if (q.shown > 0.02 && called(q.t) > 0.8) pointer(q, P);
    g.globalAlpha = labels;
    for (const q of tags) if (q.shown > 0.02) label(q, dpr);
    g.globalAlpha = 1;
    flying(now);
  }

  /* under the names, on its spot of the ground: it grows and shrinks with the land. Framed, what is to show of it is all on the screen or it is not there */
  function skyline(now, far, grown, framed) {
    if (!london) return;
    london.gone();
    const spot = london.seat || stands;
    if (!spot || far <= 0) return;
    const [x, y] = pr(spot.base[0], 0, spot.base[1]);
    const width = spot.width * Math.min(2, spot.dist / view.dist);
    const a = free();
    if (spot === stands && framed && grown === null && (x - HALF * width < a.x - 1 || x + HALF * width > a.x + a.w + 1 || y - HIGH * width < a.y - 1 || y - (1 - POKES) * HIGH * width > a.y + a.h + 1)) return;
    london.paint(g, x, y, width, { dark: dark(), alpha: far, grown, now, shows: spot === stands ? POKES : 1 });
  }

  return {
    draw,
    /* where London has its place, for tests: it is drawn there once its picture is here */
    get london() {
      if (!stands) return null;
      const [x, y] = pr(stands.base[0], 0, stands.base[1]);
      return [x - HALF * stands.width, y - HIGH * stands.width, 2 * HALF * stands.width, POKES * HIGH * stands.width];
    },
    burst,
    tag,
    /* a name is still coming, going or being given its place */
    get lively() {
      return lively;
    },
    /* the canvas has been wiped, or (`all`) the names need new places */
    forget: () => {
      drawn = '';
    },
    /* give the names their places for this view ahead of time */
    async prepare(turn) {
      while (!arrange(4)) await turn();
    },
    /* where the names and their pointers are and which are showing, for tests */
    get placed() {
      return tags
        .filter((q) => q.base && q.shown)
        .map((q) => ({ slug: q.t.slug, box: [q.x, q.y, q.w, q.h], line: [tip([q.x, q.y, q.w, q.h], q.at, q.t), q.at], size: q.fs, shown: q.shown }));
    },
    townAt: (x, y) => hits.find((i) => inside(x, y, i.box))?.t || null,
    clear: () => {
      leaves = [];
      hits = [];
      drawn = '';
    },
  };
}
