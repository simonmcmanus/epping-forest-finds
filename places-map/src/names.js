/* Names, pointers, station signs and flying leaves, drawn crisply on a second canvas over the scene.
   A name never sits on the land: only its pointer crosses to the town, or to its station when it has one. With a mouse a
   name comes when its town is pointed at. Where nothing can be pointed at (`always`) they all stay, and one with no clean
   place is left out. */
import { RED, ORANGE, BLUE, RAIL_BLUE, DEPTH } from './constants.js';
import { S } from './settings.js';
import { clamp, cnv, lerp, rnd, smooth, trace } from './util.js';

const LIGHT = {
  pill: '#fffefa',
  edge: 'rgba(47,107,57,.55)',
  ink: '#1d2f20',
  hot: '#1f4a28',
  hotInk: '#fffefa',
  halo: 'rgba(255,255,255,.95)',
  line: '#24402a',
  shadow: 'rgba(25,40,25,.28)',
  cloud: '#4b5f66',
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
  cloud: '#dfe5e8',
};

/* how many more orders to try where every name has to have a place */
const ORDERS = 24;

export const font = (size, weight = 700) => `${weight} ${size}px "Roboto Slab",Georgia,serif`;
export const inside = (x, y, b) => x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3];

export function names({ g, W, ends, cam, probe, aim, pr, to, view, off, size, free, phone, always, calm, dark, heightOf, trainNear, pointed }) {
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

  /* the signs that say where the lines go */
  function clouds(c) {
    const { w } = size();
    const area = free();
    const fs = phone() ? 10.5 : 13;
    g.font = font(fs, 700);
    const n = 'To London';
    const tw = g.measureText(n).width;
    return ends
      .filter((e) => !e.small)
      .map((e) => {
        const p = pr(e.p[0], -0.6, e.p[1] + 4.2, c);
        const x = clamp(p[0] - tw / 2, area.x + 4, Math.min(w, area.x + area.w) - tw - 4);
        return { n, fs, x, y: p[1], box: [x - 6, p[1] - 12, tw + 12, 24] };
      });
  }

  /* ---------- choosing a place for every name ---------- */
  let laid = '';
  let list = [];
  let hits = [];
  let work = null;
  let working = '';
  const at = {};
  /* the view the names were given their places for */
  const forView = { dist: 0, yaw: 0, x: 0, z: 0 };
  const inPlace = () =>
    !!laid &&
    Math.abs(to.dist / forView.dist - 1) < 0.01 &&
    Math.abs(to.yaw - forView.yaw) < 0.06 &&
    Math.hypot(to.x - forView.x, to.z - forView.z) < 0.6 &&
    Math.abs(view.dist / to.dist - 1) < 0.02 &&
    Math.abs(view.yaw - to.yaw) < 0.02 &&
    Math.hypot(view.x - to.x, view.z - to.z) < 1;
  /* It is a long sum, so it is done a little at a time, ready for when it is wanted. True when every name has its place */
  function arrange(ms) {
    const { w, h } = size();
    const area = free();
    const key = `${w},${h},${area.x},${area.y},${area.w},${area.h},${Math.round(to.dist)},${Math.round(to.yaw * 10)},${Math.round(to.x)},${Math.round(to.z)}`;
    if (key === laid) return true;
    if (key !== working) {
      working = key;
      work = places(w, h, area);
    }
    const until = performance.now() + ms;
    while (!work.next().done) if (performance.now() >= until) return false;
    laid = key;
    for (const k of ['dist', 'yaw', 'x', 'z']) forView[k] = to[k];
    work = null;
    return true;
  }
  function* places(w, h, area) {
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
    x.lineWidth = 16;
    for (const r of W.routes) {
      x.beginPath();
      r.p.forEach((p, i) => {
        const q = pr(p[0], 0, p[1], probe);
        i ? x.lineTo(...q) : x.moveTo(...q);
      });
      x.stroke();
    }
    for (const m of W.marks) {
      const a = pr(m.q[0], 0, m.q[1], probe);
      const b = pr(m.q[0], m.H, m.q[1], probe);
      const hh = (a[1] - b[1]) * S.hoverOne;
      const up = a[1] - pr(m.q[0], S.hoverLift, m.q[1], probe)[1];
      x.fillRect(a[0] - hh * 0.5, a[1] - hh - up, hh, hh);
    }
    yield;
    const d = x.getImageData(0, 0, mw, mh).data;
    yield;
    const sum = new Int32Array((mw + 1) * (mh + 1));
    for (let j = 0; j < mh; j++) {
      let row = 0;
      for (let i = 0; i < mw; i++) {
        row += d[(j * mw + i) * 4 + 3] > 60 ? 1 : 0;
        sum[(j + 1) * (mw + 1) + i + 1] = sum[j * (mw + 1) + i + 1] + row;
      }
    }
    const covered = (b) => {
      const l = clamp(Math.floor(b[0] / Q), 0, mw);
      const r = clamp(Math.ceil((b[0] + b[2]) / Q), 0, mw);
      const t = clamp(Math.floor(b[1] / Q), 0, mh);
      const e = clamp(Math.ceil((b[1] + b[3]) / Q), 0, mh);
      return sum[e * (mw + 1) + r] - sum[t * (mw + 1) + r] - sum[e * (mw + 1) + l] + sum[t * (mw + 1) + l];
    };
    const all9 = always();
    const gap = !phone() ? 30 : all9 ? 6 : 10;
    const onLand = (b) => {
      const n = covered([b[0] - gap, b[1] - gap, b[2] + gap * 2, b[3] + gap * 2]);
      return n ? 1e5 + n * 14 : 0;
    };

    const fs = phone() ? 12 : area.w < 560 ? 13 : 15;
    const fixed = clouds(probe).map((t) => t.box);
    const all = W.towns.map((t) => {
      g.font = font(fs);
      const lines = phone() && t.name.length > 11 ? t.name.split(' ') : [t.name];
      const tw = Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width)) + (t.station ? wing() * 2 + 18 : 20));
      const th = Math.max(t.station ? Math.ceil(badgeR() * 2 + 3) : 0, Math.ceil(lines.length * fs * 1.2 + 11));
      return { t, fs, lines, w: tw, h: th, at: spot(t, probe) };
    });
    const rail = W.routes.filter((r) => r.trains).flatMap((r) => r.p.filter((_, i) => i % 2 === 0).map((p) => pr(p[0], 0, p[1], probe)));
    const along = (e, a) => {
      let n = 0;
      for (let u = 0.12; u < 1; u += 0.11) {
        const px = lerp(a[0], e[0], u);
        const py = lerp(a[1], e[1], u);
        if (rail.some((p) => Math.abs(p[0] - px) < 6 && Math.abs(p[1] - py) < 6)) n++;
      }
      return n * (all9 ? 45 : 14);
    };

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
      ...(all9 ? Array.from({ length: ORDERS }, (_, n) => (i) => rnd(n + 3, i.t.i * 7 + 1)) : []),
    ];
    const reach = (d) => (all9 ? d + (d * d) / 70 : d);
    const step = phone() ? 6 : 12;
    /* every place each name could have by itself, the best first */
    for (const it of all) {
      it.could = [];
      for (let y = area.y; y <= area.y + area.h - it.h; y += step) {
        for (let px = area.x; px <= area.x + area.w - it.w; px += step) {
          const b = [px, y, it.w, it.h];
          const wet = onLand(b);
          if ((all9 && wet) || fixed.some((o) => hit(b, o, 4))) continue;
          const e = tip(b, it.at, it.t);
          let cost = reach(Math.hypot(e[0] - it.at[0], e[1] - it.at[1])) + wet + Math.abs(y + it.h / 2 - it.at[1]) * 0.5;
          for (const o of all) if (o !== it && inside(...o.at, [px - 6, y - 6, it.w + 12, it.h + 12])) cost += 900;
          it.could.push({ box: b, e, cost });
        }
      }
      it.could.sort((a, b) => a.cost - b.cost);
      yield;
    }
    let best = null;
    for (const order of orders) {
      const done = [];
      let total = 0;
      for (const it of [...all].sort((a, b) => order(a) - order(b))) {
        let pick = null;
        for (const c of it.could) {
          if (pick && c.cost >= pick.cost) break;
          if (done.some((o) => hit(c.box, o.box, 6))) continue;
          let cost = c.cost + (c.along ??= along(c.e, it.at));
          for (const o of done) {
            if (crosses(c.e, it.at, o.e, o.at)) cost += 400;
            if (through(c.e, it.at, o.box) || through(o.e, o.at, c.box)) cost += all9 ? 1e6 : 600;
          }
          if (!pick || cost < pick.cost) pick = { box: c.box, e: c.e, cost };
        }
        if (all9 && (!pick || pick.cost >= 1e6)) {
          total += 1e7;
          continue;
        }
        if (!pick) {
          total += 1e7;
          pick = { box: [area.x, area.y + done.length * 40, it.w, it.h], e: [area.x, area.y], cost: 0 };
        }
        done.push({ ...it, ...pick });
        total += pick.cost;
        yield;
      }
      if (!best || total < best.total) best = { total, done };
    }
    list = best.done;
  }

  /* ---------- drawing ---------- */
  /* ring 100 across, 19 thick; bar 123 by 20, all on a thin white keyline */
  function badge(x, y, R, central) {
    const t = R * 0.38;
    const bw = R * 2.46;
    const bh = R * 0.42;
    const k = Math.max(1, R * 0.15);
    g.save();
    g.shadowColor = 'rgba(20,35,20,.35)';
    g.shadowBlur = 5;
    g.shadowOffsetY = 1.5;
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
  function dot(s) {
    const on = s.town && pointed() === s.town.slug;
    const big = W.towns.some((t) => t.station === s);
    const want = on && !(!calm() && !big && trainNear(s.p, 3)) ? 1 : 0;
    s.a = calm() ? want : lerp(s.a ?? 0, want, part(want ? 0.3 : 0.14));
    if (s.a < 0.02) return on;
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
    return true;
  }
  function pointer(q, P) {
    const { t } = q.it;
    const far = tip([q.x, q.y, q.it.w, q.it.h], q.at, t);
    g.globalAlpha = Math.min(1, q.a * 2);
    g.lineCap = 'round';
    g.strokeStyle = P.halo;
    g.lineWidth = 4.5;
    g.beginPath();
    g.moveTo(lerp(q.at[0], far[0], q.a), lerp(q.at[1], far[1], q.a));
    g.lineTo(...q.at);
    g.stroke();
    g.strokeStyle = P.line;
    g.lineWidth = 1.7;
    g.stroke();
    if (t.station) return;
    g.beginPath();
    g.arc(...q.at, 3.6, 0, 7);
    g.fillStyle = '#fff';
    g.fill();
    g.stroke();
  }
  function label(q, P) {
    const { it } = q;
    const { t } = it;
    const { w } = size();
    const hot = pointed() === t.slug;
    t.big = calm() ? (hot ? 1.1 : 1) : lerp(t.big || 1, hot ? 1.16 : always() ? 1 : 0.8, part(0.28));
    const mx = q.x + it.w / 2;
    const my = q.y + it.h / 2;
    const half = (it.w * t.big) / 2 + 4;
    g.globalAlpha = smooth(0.35, 0.9, q.a);
    g.save();
    g.translate(t.big > 1 ? clamp(mx, half, w - half) : mx, my);
    g.scale(t.big, t.big);
    g.translate(-mx, -my);
    const b = [q.x, q.y, it.w, it.h];
    const sd = side(b, q.at);
    const H = hub(b, q.at);
    const px = t.station && sd < 0 ? H[0] : q.x;
    const pw = t.station ? it.w - wing() : it.w;
    g.beginPath();
    g.roundRect(px, q.y, pw, it.h, Math.min(15, it.h / 2));
    g.save();
    g.shadowColor = P.shadow;
    g.shadowBlur = 10;
    g.shadowOffsetY = 3;
    g.fillStyle = hot ? P.hot : P.pill;
    g.fill();
    g.restore();
    g.strokeStyle = hot ? P.hot : P.edge;
    g.lineWidth = hot ? 2.4 : 1.2;
    g.stroke();
    g.textAlign = 'center';
    g.fillStyle = hot ? P.hotInk : P.ink;
    g.font = font(it.fs);
    let y = q.y + (it.h - it.lines.length * it.fs * 1.2) / 2 + it.fs * 0.63;
    for (const l of it.lines) {
      g.fillText(l, t.station ? mx - sd * (wing() + 1) : mx, y);
      y += it.fs * 1.2;
    }
    if (t.station) badge(...H, badgeR(), t.station.central);
    g.restore();
    /* never less than a finger wide or high */
    const [wide, high] = [Math.max(it.w, always() ? 44 : 0), Math.max(it.h, always() ? 44 : 0)];
    if (q.a > 0.6) hits.push({ t, box: [q.x - (wide - it.w) / 2, q.y - (high - it.h) / 2, wide, high] });
  }

  let leaves = [];
  function burst(m, now) {
    for (let i = 0; i < S.leaves; i++) {
      const a = rnd(i, m.x * 999) * Math.PI * 2;
      const v = 4 + rnd(i, 2) * 7;
      leaves.push({
        t0: now,
        life: 1000 + rnd(i, 3) * 700,
        x: m.q[0] + Math.cos(a) * m.v.w * 0.7,
        z: m.q[1] + Math.sin(a) * 0.8,
        y: S.lift + m.H * (0.25 + rnd(i, 4) * 0.35),
        vx: Math.cos(a) * v,
        vz: Math.sin(a) * v * 0.6,
        vy: 7 + rnd(i, 5) * 7,
        r: rnd(i, 6) * 6,
        c: ['#8fae3c', '#c9b43a', '#6f9430', '#d99a35'][i % 4],
      });
    }
  }
  function flying(now) {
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
  /* `labels` is how much of them there is, from 0 in a town by itself to 1 over the whole forest */
  function draw(now, { dpr, labels, moving }) {
    frames = clamp(((now - before) * 60) / 1000, 0.25, 6);
    before = now;
    const { w, h } = size();
    const on = labels ? pointed() : null;
    const ready = labels > 0 && !moving && arrange(on ? 10 : 3);
    const all = always() && labels > 0 && inPlace();
    const key = `${labels},${all && ready},${on},${dpr},${w},${h},${dark()},${view.x},${view.z},${view.dist},${view.yaw},${view.pitch},${view.free},${off.x},${off.y},${leaves.length}`;
    const waiting = labels > 0 && (!!on || always()) && !moving && !ready;
    if (key === drawn && !lively && !leaves.length) {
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
    for (const s of W.stations) if (dot(s)) lively = true;
    if (!labels) {
      flying(now);
      return;
    }
    const items = [];
    for (const it of list) {
      const p = (at[it.t.slug] ||= [it.box[0], it.box[1]]);
      /* one that stays put is moved while it cannot be seen, never across the land */
      const moves = always() && (it.t.shown || 0) > 0.02 && Math.hypot(it.box[0] - p[0], it.box[1] - p[1]) > 3;
      const on = always() ? all && !moves : pointed() === it.t.slug;
      const was = it.t.shown ?? 0;
      it.t.shown = calm() ? +on : lerp(was, +on, part(on ? 0.3 : 0.14));
      if (moves || (all ? it.t.shown < 0.99 || it.t.slug === pointed() || Math.abs((it.t.big || 1) - 1) > 0.01 : on || it.t.shown > 0.02))
        lively ||= !calm() || moves || was !== it.t.shown;
      const f = calm() || it.t.shown < 0.02 ? 1 : moves ? 0 : part(0.2);
      p[0] += (it.box[0] - p[0]) * f;
      p[1] += (it.box[1] - p[1]) * f;
      if (it.t.shown < 0.02) continue;
      items.push({ it, x: p[0], y: p[1], at: spot(it.t, cam), a: it.t.shown * labels });
    }
    for (const q of items) pointer(q, P);
    g.globalAlpha = 1;
    g.globalAlpha = labels;
    for (const t of clouds(cam)) {
      g.font = font(t.fs, 700);
      g.textAlign = 'left';
      g.strokeStyle = P.halo;
      g.lineWidth = 4;
      g.lineJoin = 'round';
      g.strokeText(t.n, t.x, t.y);
      g.fillStyle = P.cloud;
      g.fillText(t.n, t.x, t.y);
    }
    for (const q of items) label(q, P);
    g.globalAlpha = 1;
  }

  return {
    draw,
    burst,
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
    /* where the names are and which are showing, and the signs at the ends of the lines, for tests */
    get placed() {
      return list.map((i) => ({ slug: i.t.slug, box: i.box, size: i.fs, shown: i.t.shown || 0 }));
    },
    get signs() {
      return clouds(cam).map((sign) => sign.box);
    },
    townAt: (x, y) => hits.find((i) => inside(x, y, i.box))?.t || null,
    clear: () => {
      leaves = [];
      hits = [];
      drawn = '';
    },
  };
}
