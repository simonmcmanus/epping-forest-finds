/* The 3D map itself: one scene, one camera, and what a pointer does to them. index.js loads the pictures and starts it. */
import * as T from 'three';
import { DEPTH, GH, YAW, CAR } from './constants.js';
import { OPENING, S } from './settings.js';
import { buildWorld } from './world.js';
import { herdKey, herds } from './cows.js';
import { plan } from './planting.js';
import { cliffPaint, ground } from './ground.js';
import { banks, country, lights, towns } from './scenery.js';
import { railway } from './rails.js';
import { trains } from './trains.js';
import { youMarker } from './you.js';
import { dives } from './dive.js';
import { font, inside, names } from './names.js';
import { clamp, distLine, lerp, noise, rnd, shift, smooth, texture, xy } from './util.js';

/* the fade on and off where there is no move to carry the change, in seconds */
const FADE = 0.3;
/* monuments, cows and trees keep one modest size over the app's map, in pixels: [phone, wider] */
const MONUMENT = [25, 38];
const COW = [17, 30];
const TREE = [11, 15, 40];

export const herdsNow = (host, W) => herdKey(herds(host.cows(), { xy, distLine, towns: W.towns, townOf: W.townOf }));

export function start({ host, R, canvas, over, tex, size }) {
  const W = buildWorld(host.cows());
  const layout = herdKey(W.herds);
  const g = over.getContext('2d');
  const calm = () => !!host.calm();
  const phone = () => size().w < 800;
  const aniso = Math.min(8, R.capabilities.getMaxAnisotropy());
  const night = { value: host.dark() ? 1 : 0 };
  const cutNight = { value: night.value };

  /* ---------- the scene ---------- */
  const scene = new T.Scene();
  const cam = new T.PerspectiveCamera(24, 1, 1, 1400);
  cam.rotation.order = 'YXZ';
  const probe = cam.clone();
  const light = lights(scene, phone());
  const beyond = country(scene, aniso);
  const { trees, houses } = plan(W);
  const paint = ground(W, trees, houses, Math.min(phone() ? 22 : 30, R.capabilities.maxTextureSize / GH));
  const grain = texture(noise(256, 6, 21, 96, 160), aniso);
  grain.wrapS = grain.wrapT = T.RepeatWrapping;
  grain.colorSpace = T.NoColorSpace;
  const cliff = texture(cliffPaint(), aniso);
  cliff.wrapS = T.RepeatWrapping;
  const groups = towns({ scene, W, tex, trees, houses, ground: paint.canvas, cliff, grain, aniso, night: cutNight });
  const links = new T.Group();
  scene.add(links);
  const rails = railway({ W, groups, links, shift, depth: DEPTH, aniso, rnd, lane: CAR.lane });
  const { ends, puffs } = banks({ scene, W, groups, aniso, night: cutNight });
  const anim = W.towns.map(() => ({ y: 0, v: 0, dim: 0, glow: 0, top: null }));
  const heightOf = (t) => anim[t.i].y;
  const fleet = trains({
    W,
    scene,
    aniso,
    night,
    liftAt: (p) => {
      const t = W.townOf(p);
      return t ? heightOf(t) : 0;
    },
  });
  const windy = [...W.towns.map((t) => t.trees), ...puffs].map((m) => m.material.uniforms.time);
  const townBy = (slug) => W.towns.find((t) => t.slug === slug) || null;

  /* ---------- the camera ---------- */
  /* `free` is how far the picture is shifted into the part of the screen the app leaves clear: 1 in the forest, 0 over the app's map */
  const view = { x: 0, z: 0, dist: 300, yaw: YAW, pitch: 0.92, free: 1 };
  const to = { ...view };
  const area = () => {
    const { w, h } = size();
    const i = host.insets() || {};
    const [l, t, r, b] = [i.left || 0, i.top || 0, i.right || 0, i.bottom || 0].map((v) => v + 8);
    return { x: l, y: t, w: Math.max(80, w - l - r), h: Math.max(80, h - t - b) };
  };
  function aim(c, v) {
    const { w, h } = size();
    const a = area();
    const cosP = v.pitch >= Math.PI / 2 ? 0 : Math.cos(v.pitch);
    c.position.set(v.x + Math.sin(v.yaw) * cosP * v.dist, Math.sin(v.pitch) * v.dist, v.z + Math.cos(v.yaw) * cosP * v.dist);
    c.rotation.set(-v.pitch, v.yaw, 0);
    c.aspect = w / h;
    c.setViewOffset(w, h, (w / 2 - a.x - a.w / 2) * v.free, (h / 2 - a.y - a.h / 2) * v.free, w, h);
    c.updateMatrixWorld();
  }
  const V = new T.Vector3();
  const pr = (x, y, z, c = cam) => {
    const { w, h } = size();
    V.set(x, y, z).project(c);
    return [((V.x + 1) / 2) * w, ((1 - V.y) / 2) * h];
  };
  /* a painted thing leans towards us, more so when looked at from above, so its top on the screen is along that lean */
  const lean = () => (dive.on ? lerp(0.55, 1, dive.settled) : 0.55);
  function crown(q, y, H, c = cam) {
    const a = lean();
    V.setFromMatrixColumn(c.matrixWorld, 1).multiplyScalar(a);
    V.y += 1 - a;
    V.normalize();
    return pr(q[0] + V.x * H, y + V.y * H, q[1] + V.z * H, c);
  }
  /* the view that puts all these points in the clear part of the screen, filling this share of it */
  function fit(points, yaw, pitch, share) {
    const { h } = size();
    const a = area();
    const mean = (k) => points.reduce((s, p) => s + p[k], 0) / points.length;
    const v = { x: mean(0), z: mean(2), dist: 300, yaw, pitch, free: 1 };
    for (let i = 0; i < 14; i++) {
      aim(probe, v);
      let b = [1e9, 1e9, -1e9, -1e9];
      for (const p of points) {
        const q = pr(...p, probe);
        b = [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])];
      }
      const k = Math.max((b[2] - b[0]) / (a.w * share[0]), (b[3] - b[1]) / (a.h * share[1]));
      const per = (2 * v.dist * Math.tan((cam.fov * Math.PI) / 360)) / h;
      const dx = ((b[0] + b[2]) / 2 - (a.x + a.w / 2)) * per;
      const dy = (((b[1] + b[3]) / 2 - (a.y + a.h / 2)) * per) / Math.sin(pitch);
      v.x += dx * Math.cos(yaw) + dy * Math.sin(yaw);
      v.z += -dx * Math.sin(yaw) + dy * Math.cos(yaw);
      v.dist *= lerp(1, k, 0.9);
    }
    return v;
  }
  /* with a mouse there is room for a building to rise and grow when it is pointed at */
  const edges = () => [
    ...W.towns.flatMap((t) => t.poly.filter((_, i) => i % 6 === 0).map((p) => [p[0], 0, p[1]])),
    ...W.marks.map((m) => [m.stand[0], phone() ? m.H : S.hoverLift + m.H * S.hoverOne, m.stand[1]]),
    ...ends.filter((e) => !e.small).map((e) => [e.p[0], 0, e.p[1] + 2]),
  ];
  let room = 300;
  /* on a wide map the names need room at the sides; on a narrow one the land comes first */
  function frame(yaw = YAW) {
    Object.assign(to, fit(edges(), yaw, S.tilt + (phone() ? 0.08 : 0), area().w < 560 ? [0.98, 0.97] : [0.62, 0.94]));
    room = to.dist;
    label.forget();
  }
  const homeward = () => {
    frame();
    return { ...to };
  };

  /* ---------- the pieces that follow the camera ---------- */
  let hover = null;
  let hoverAt = 0;
  let press = null;
  /* the building or cow under the pointer */
  let one = null;
  let now = 0;
  let wind = 0;
  let introT = 1e9;
  /* where the opening starts: the app's own view of the whole forest */
  let opening = null;
  let finished = null;
  /* 0 hidden, 1 shown, heading for `shown` */
  let fade = 0;
  let shown = 0;

  const label = names({
    g,
    W,
    ends,
    cam,
    probe,
    aim,
    pr,
    to,
    view,
    size,
    free: area,
    phone,
    calm,
    heightOf,
    dark: () => host.dark(),
    trainNear: fleet.near,
    pointed: () => (dive.on ? null : hover || press),
  });
  const finish = (value) => {
    const f = finished;
    finished = null;
    f?.(value);
  };
  const dive = dives({
    scene,
    R,
    cam,
    view,
    size,
    host,
    calm,
    homeward,
    landed(o) {
      /* on a town page the scene stays, as glass; anywhere else its work is done */
      if (!o.slug || o.mark || o.away) shown = 0;
      else finish(true);
    },
    left() {
      label.forget();
      finish(true);
    },
  });
  const you = youMarker({
    aniso,
    calm,
    font,
    pr,
    cam,
    lean,
    things: [
      ...trees.map((q) => ({ x: q.x, z: q.y, h: () => q.h, w: () => q.w, lift: () => (q.t ? heightOf(q.t) : 0) })),
      ...W.marks.map((m) => ({
        x: m.stand[0],
        z: m.stand[1],
        h: () => m.H * Math.max(m.pop, 0.01),
        w: () => m.W * Math.max(m.pop, 0.01) * 1.25,
        lift: () => heightOf(m.town),
      })),
    ],
  });
  function standHere() {
    const fix = host.you();
    if (!fix) return you.place(null);
    const p = xy(fix.lon, fix.lat);
    const t = W.townOf(p);
    /* only on or beside the land: further off it would stand in open country a long way from anything */
    if (!t && !W.towns.some((o) => distLine(...p, o.poly, true) < 6)) return you.place(null);
    you.place(p, t ? groups[t.i] : scene, t ? 0 : DEPTH);
  }

  /* ---------- the opening: the app's map lies on the land, then the woods and buildings grow through it ---------- */
  const rank = new Map([...W.towns].sort((a, b) => b.c[1] - a.c[1]).map((t, i) => [t, i]));
  const landAt = (t) => OPENING.land(rank.get(t), W.towns.length);
  const skip = () => {
    if (introT < OPENING.length) introT = 1e9;
  };
  function openingStep(ms) {
    introT += ms;
    const K = OPENING.length / 5200;
    const p = (a, b) => smooth(a * K, b * K, introT);
    const early = introT < OPENING.length;
    const there = dive.on ? 1 - dive.gone : 1;
    for (const t of W.towns) t.uniforms[0].seed.value = (introT - landAt(t)) / 1000;
    links.position.y = -DEPTH * 1.6 * (1 - p(2300, 3100));
    links.visible = introT > 2300 * K && there > 0.01;
    for (const c of puffs) {
      c.material.uniforms.op.value = p(2700, 3500) * there;
      c.visible = c.material.uniforms.op.value > 0;
    }
    fleet.place((k) => p(3000 + k * 130, 3400 + k * 130) * there);
    let flat = 0;
    if (early && opening) {
      flat = 1 - smooth(...OPENING.sheet, introT);
      const e = smooth(...OPENING.camera, introT);
      dive.lay(opening.map, { op: flat, reach: 1e6, edge: smooth(0, 500, introT) });
      const from = opening.view;
      for (const k of ['x', 'z', 'yaw', 'pitch', 'free']) view[k] = lerp(from[k], to[k], e);
      view.dist = from.dist * Math.pow(to.dist / from.dist, e);
    } else if (opening) {
      opening = null;
      if (!dive.on) dive.hide();
      finish(true);
    }
    rails.fade(Math.min(1 - flat, there));
    over.style.opacity = p(3700, 4500) * dive.names * fade;
  }

  /* ---------- moving things ---------- */
  const matrix = new T.Matrix4();
  function graze(dt, k) {
    for (const h of W.herds) {
      if (!calm()) h.life.step(dt, view.yaw);
      const own = h.town.slug === dive.slug;
      const e = own ? dive.settled : 0;
      const dx = own ? (h.c[0] - h.q[0]) * e : 0;
      const dy = own ? (h.c[1] - h.q[1]) * e : 0;
      const scale = !dive.on ? 1 : own ? lerp(1, COW[phone() ? 0 : 1] / (h.H * k), e) : 1 - dive.gone;
      Object.assign(h, { dx, dy, scale });
      const { at, cell, more } = h.mesh.geometry.attributes;
      const n = Math.min(h.life.cows.length, S.cows);
      h.life.cows.forEach((c, i) => {
        const mine = one?.cow === c;
        if (mine) Object.assign(c, { do: 'look', left: 0.7, to: null, frame: 8 });
        c.big = calm() ? (mine ? 1.7 : 1) : lerp(c.big || 1, mine ? 1.7 : 1, 1 - Math.exp(-14 * dt));
        const H = h.H * c.k * c.big * scale;
        at.setXYZW(i, c.x + dx, -0.03, c.y + dy, H);
        more.setXYZ(i, (H * 4) / 3, c.tone, c.face);
        cell.setXYZW(i, (c.frame % 4) / 4, 1 - (Math.floor(c.frame / 4) + 1) / 3, 0.25, 1 / 3);
        const s = scale;
        h.shade.setMatrixAt(i, matrix.makeScale(H * 0.52, 1, H * 0.2).setPosition(c.x + dx + 0.1 * s, 0.07, c.y + dy - 0.02 * s));
      });
      for (const a of [at, more, cell, h.shade.instanceMatrix]) a.needsUpdate = true;
      h.mesh.geometry.instanceCount = h.shade.count = n;
      const u = h.mesh.material.uniforms;
      const q = h.town.uniforms[0];
      for (const key of ['kick', 'amp', 'seed']) u[key].value = q[key].value;
      u.from.value.copy(q.from.value);
      h.shade.visible = introT > landAt(h.town) + 760 && scale > 0.01;
    }
  }

  const damp = (stiff, bounce) => 2 * Math.sqrt(stiff) * (1 - bounce / 100);
  const townDamp = damp(S.townStiff, S.townBounce);
  const markDamp = damp(S.markStiff, S.markBounce);
  function lifting(dt) {
    const f = calm() ? 1 : 1 - Math.pow(0.012, dt);
    const chosen = dive.slug;
    W.towns.forEach((t, i) => {
      const a = anim[i];
      const mine = chosen === t.slug;
      const goal = (mine && dive.up ? S.lift : dive.on ? 0 : hover === t.slug ? S.hoverLift : 0) - (press === t.slug ? S.press : 0);
      if (!dive.on || dive.up) a.top = null;
      if (calm()) a.y = goal;
      else if (dive.on && !(dive.up && mine)) {
        a.v = 0;
        if (mine && !dive.back) {
          a.top ??= a.y;
          a.y = a.top * dive.fall;
        } else a.y += (goal - a.y) * (1 - Math.exp(-9 * dt));
      } else {
        for (let n = 0; n < 4; n++) {
          a.v += (((goal - a.y) * S.townStiff - a.v * townDamp) * dt) / 4;
          a.y += (a.v * dt) / 4;
        }
      }
      a.dim += ((dive.on ? (mine ? 0 : S.dim) : hover && hover !== t.slug ? S.hoverDim : 0) - a.dim) * f;
      a.glow = lerp(a.glow, !dive.on && (hover === t.slug || press === t.slug) ? 1 : 0, f);
      const [turf, side] = t.mesh.material;
      turf.emissive.setRGB(0.13 * a.glow, 0.12 * a.glow, 0.03 * a.glow).multiplyScalar(1 - night.value * 0.55);
      side.emissive.setRGB(0.1 * a.glow, 0.07 * a.glow, 0.03 * a.glow).multiplyScalar(1 - night.value * 0.55);
      const c = 1 - a.dim * 0.24;
      turf.color.setScalar(c);
      side.color.setScalar(c);
      const wood = t.uniforms[0];
      wood.kick.value += dt;
      wood.sway.value = calm() ? 0 : S.sway;
      groups[i].position.y = a.y;
      for (const u of t.uniforms) u.dim.value = Math.min(0.92, a.dim * 0.55);
    });
  }
  /* the size a monument keeps over the app's map */
  const kept = (m, k) => (MONUMENT[phone() ? 0 : 1] * Math.sqrt(m.H / 10.4)) / (m.H * k);
  function growing(dt, k) {
    W.marks.forEach((m) => {
      const mine = m.t === dive.slug;
      const order = m.order;
      const hop = dive.up && mine && dive.age * 1000 > order * 70;
      const size1 = mine && dive.on ? kept(m, k) : 1;
      let goal = 1;
      if (introT < landAt(m.town) + OPENING.marks) goal = 0;
      else if (hop) goal = S.pop;
      else if (dive.on && !dive.up)
        goal = !mine || (dive.mark && dive.mark !== m) ? 0 : size1 * (m === one ? 1.6 : 1) * (m === dive.mark && !shown ? 0.4 : 1);
      else if (m === one) goal = S.hoverOne;
      else if (hover === m.t && now - hoverAt > order * S.hoverGap) goal = S.hoverPop;
      if (hop && !m.out) {
        m.out = true;
        if (!calm()) label.burst(m, now);
      }
      if (!dive.on) m.out = false;
      /* over the app's map a zoom changes the size at once; only the pointer's own part of it springs */
      if (dive.clear && m.k) {
        m.pop *= m.k / k;
        m.speed *= m.k / k;
      }
      m.k = dive.clear ? k : 0;
      if (calm()) {
        m.pop = goal;
        m.speed = 0;
      } else {
        for (let n = 0; n < 4; n++) {
          m.speed += (((goal - m.pop) * S.markStiff - m.speed * markDamp) * dt) / 4;
          m.pop += (m.speed * dt) / 4;
        }
      }
      const e = mine ? dive.settled : 0;
      m.q = [lerp(m.stand[0], m.p[0], e), lerp(m.stand[1], m.p[1], e)];
      m.mesh.geometry.attributes.at.setXYZW(0, m.q[0], -m.H * 0.012 * (1 - e), m.q[1], m.H);
      m.mesh.geometry.attributes.at.needsUpdate = true;
      m.mesh.position.y = Math.max(0, m.pop - 1) * 1.1 * (1 - e);
      const u = m.mesh.material.uniforms;
      u.pop.value = Math.max(0, m.pop);
      u.give.value = clamp((m.speed * 0.045 * S.squash) / Math.max(size1, 0.02), -0.12 * S.squash, 0.16 * S.squash);
      m.mesh.visible = m.pop > 0.003;
    });
  }

  /* over the app's map only the trees in real woodland stay, and none in front of a building */
  function thin(t, k) {
    const gap = (phone() ? 15 : 24) / k;
    const stay = t.trees.geometry.attributes.stay;
    const mine = W.marks.filter((m) => m.t === t.slug);
    const first = !t.base;
    t.base = t.wood.map((v) => {
      const hides = mine.some((m) => Math.abs(m.p[0] - v.x) < gap && v.y > m.p[1] - gap * 0.4 && v.y < m.p[1] + gap);
      return v.wood && !v.side && !v.bush && !hides ? 1 : 0;
    });
    t.goal = [...t.base];
    if (first) {
      stay.array.set(t.base);
      stay.needsUpdate = true;
    }
    t.thinned = k;
    repinned = true;
  }
  /* where a tree is drawn over the app's map, in screen pixels */
  function treeBox(t, v, stay) {
    const size = stay * t.uniforms[0].keep.value * dive.k;
    const [x, y] = pr(v.x, 0, v.y);
    const w = v.w * size;
    const h = v.h * size;
    return { x: x - w / 2, y: y - h, w, h };
  }
  /* nor any over one of the app's own pins: those trees shrink away, and grow back when the pin has gone by */
  let repinned = false;
  let pinnedAt = '';
  function clearPins(dt) {
    const t = townBy(dive.slug);
    if (!t?.base || !dive.clear) return;
    const stay = t.trees.geometry.attributes.stay;
    const where = [t.slug, view.x, view.z, view.dist].join();
    if (repinned || where !== pinnedAt) {
      repinned = false;
      pinnedAt = where;
      const pins = host.pins?.() || [];
      t.wood.forEach((v, i) => {
        if (!t.base[i]) return (t.goal[i] = 0);
        const b = pins.length ? treeBox(t, v, 1) : null;
        t.goal[i] = pins.some((p) => b.x < p.x + p.w && b.x + b.w > p.x && b.y < p.y + p.h && b.y + b.h > p.y) ? 0 : 1;
      });
    }
    /* at once before anything has been seen, or for a reader who wants no movement */
    const f = calm() || !fade ? 1 : 1 - Math.exp(-12 * dt);
    t.goal.forEach((goal, i) => {
      const was = stay.array[i];
      if (was === goal) return;
      stay.array[i] = Math.abs(goal - was) < 0.02 ? goal : lerp(was, goal, f);
      stay.needsUpdate = true;
    });
  }
  /* what stands on the land while the app's map is under it */
  function settle(k) {
    const { on, slug, clear } = dive;
    const there = on ? 1 - dive.gone : 1;
    for (const t of W.towns) {
      const own = t.slug === slug;
      if (own && !(t.thinned > k * 0.8 && t.thinned < k * 1.25)) thin(t, k);
      groups[t.i].visible = !clear || own;
      t.mesh.visible = !clear;
      for (const I of t.solid) {
        I.scale.y = Math.max(0.001, there);
        I.visible = there > 0.01;
      }
      for (const u of t.uniforms) {
        u.away.value = own ? dive.settled : 0;
        u.lean.value = lean();
      }
      const [wood] = t.uniforms;
      t.trees.visible = (own && !dive.mark) || there > 0.01;
      wood.grow.value = own && !dive.mark ? 1 : there;
      wood.keep.value = clamp(4.1 * 0.42 * k, TREE[phone() ? 0 : 1], TREE[2]) / (4.1 * k);
    }
    rails.show(there > 0.01);
    beyond.show(!clear);
    R.shadowMap.autoUpdate = !clear;
  }

  /* ---------- one frame ---------- */
  let nightWas = -1;
  function lighting(dt) {
    const want = host.dark() ? 1 : 0;
    night.value = calm() || dt === 0 ? want : lerp(night.value, want, 1 - Math.exp(-6 * dt));
    if (Math.abs(night.value - want) < 0.004) night.value = want;
    /* pictures over the app's dark map are only a little dimmed, so they still read */
    cutNight.value = night.value * (dive.on ? 1 - 0.8 * dive.settled : 1);
    if (night.value === nightWas) return;
    nightWas = night.value;
    light(night.value);
    beyond.light(night.value);
    fleet.light();
  }
  function step(real) {
    const dt = real * S.speed;
    now += dt * 1000;
    wind += dt;
    const { h } = size();
    if (!dive.on && !opening) {
      const f = calm() ? 1 : 1 - Math.exp(-S.follow * dt);
      for (const k of ['x', 'z', 'yaw', 'pitch', 'free']) view[k] += (to[k] - view[k]) * f;
      view.dist *= Math.pow(to.dist / view.dist, f);
    }
    dive.step(dt);
    fade = calm() ? shown : clamp(fade + (Math.sign(shown - fade) * real) / FADE, 0, 1);
    if (Math.abs(fade - shown) < 0.001) fade = shown;
    if (!fade && !shown) {
      dive.stop();
      finish(true);
      return false;
    }
    canvas.style.opacity = fade;
    const k = dive.on ? dive.k : 1;
    lifting(dt);
    growing(dt, k);
    settle(k);
    for (const u of windy) u.value = calm() ? 0 : wind;
    if (!calm() && introT > (3300 * OPENING.length) / 5200 && !dive.clear) fleet.drive(dt);
    openingStep(dt * 1000);
    graze(dt, k);
    aim(cam, view);
    clearPins(dt);
    you.step(dt, now, h / (2 * view.dist * Math.tan((cam.fov * Math.PI) / 360)), dive.on ? 1 - dive.gone : smooth(2130, 2480, introT));
    lighting(dt);
    scene.fog.near = view.dist * 1.12;
    scene.fog.far = view.dist * 1.75;
    render();
    label.draw(now, { dpr: size().dpr, labels: !dive.on });
    return true;
  }
  let seen = '';
  const render = () => {
    seen = dive.clear ? [view.x, view.z, view.dist].join() : '';
    R.render(scene, cam);
  };

  /* ---------- finding what is under a point ---------- */
  const ray = new T.Raycaster();
  const spot = new T.Vector2();
  function shoot(x, y) {
    const { w, h } = size();
    ray.setFromCamera(spot.set((x / w) * 2 - 1, 1 - (y / h) * 2), cam);
  }
  const onLand = (t, x, y) => {
    shoot(x, y);
    return ray.intersectObject(t.mesh)[0]?.point || null;
  };
  /* In the forest the building in front wins. Over the app's map each has a finger-sized area, which can overlap
     another's, so there the nearest wins */
  function markAt(x, y) {
    const on = dive.on;
    let best = null;
    let near = 1e9;
    for (const m of [...W.marks].sort((a, b) => b.v.Y - a.v.Y)) {
      const H = m.H * Math.min(m.pop, 1.08);
      if (H < 0.01 || (on && m.t !== dive.slug)) continue;
      const a = pr(m.q[0], heightOf(m.town), m.q[1]);
      const b = crown(m.q, heightOf(m.town), H);
      const raw = (a[1] - b[1]) * 1.02;
      const hh = on ? Math.max(raw, phone() ? 44 : 32) : raw;
      const ww = Math.max((hh * m.W) / m.H, on ? (phone() ? 40 : 28) : 0);
      if (!inside(x, y, [a[0] - ww / 2, a[1] - hh, ww, hh])) continue;
      if (!on) return m;
      const d = Math.hypot(x - a[0], y - a[1] + raw / 2);
      if (d < near) {
        near = d;
        best = m;
      }
    }
    return best;
  }
  /* a cow from a real collar can be pointed at and opened, like a building. The rest are only scenery */
  function cowAt(x, y) {
    let best = null;
    let near = 1e9;
    for (const h of W.herds) {
      if (!h.serials.length || (dive.on && h.town.slug !== dive.slug)) continue;
      const yy = heightOf(h.town);
      for (const c of h.life.cows.slice(0, S.cows)) {
        if (c.serial === null || c.serial === undefined) continue;
        const q = [c.x + h.dx, c.y + h.dy];
        const a = pr(q[0], yy, q[1]);
        const hh = Math.max(dive.on && phone() ? 28 : 14, a[1] - crown(q, yy, h.H * c.k * h.scale)[1]);
        const d = Math.hypot(x - a[0], (y - a[1] + hh / 2) * 1.2);
        if (Math.abs(x - a[0]) < (hh * 1.25) / 2 + 3 && y < a[1] + 4 && y > a[1] - hh - 4 && d < near) {
          near = d;
          best = { cow: c, herd: h };
        }
      }
    }
    if (!best) return null;
    return (best.cow.mark ||= best);
  }
  /* the nearest tree whose crown or trunk is under the point */
  function treeAt(x, y, only, lift) {
    let best = null;
    let front = -1;
    for (const t of trees) {
      if (!t.t || (only && t.t !== only)) continue;
      const yy = lift ?? heightOf(t.t);
      const a = pr(t.x, yy, t.y);
      if (a[1] < y || a[1] <= front || Math.abs(a[0] - x) > 60) continue;
      const hh = a[1] - crown([t.x, t.y], yy, t.h)[1];
      if (y > a[1] - hh * 0.93 && Math.abs(x - a[0]) < hh * (y > a[1] - hh * 0.3 ? 0.1 : 0.3)) {
        best = t;
        front = a[1];
      }
    }
    return best;
  }
  /* a town lifts and its buildings grow when pointed at, which could slide it out from under a still pointer.
     So it keeps hold while the pointer is on any part of it, either as it stands now or as it stood at rest */
  function covers(t, x, y) {
    if (onLand(t, x, y)) return true;
    const { origin: o, direction: d } = ray.ray;
    for (const yy of [0, -DEPTH * 0.5, -DEPTH]) {
      const u = (yy - o.y) / d.y;
      if (u > 0 && W.townOf([o.x + d.x * u, o.z + d.z * u]) === t) return true;
    }
    for (const yy of [heightOf(t), 0]) {
      if (treeAt(x, y, t, yy)) return true;
      for (const m of W.marks) {
        if (m.t !== t.slug) continue;
        const a = pr(m.q[0], yy, m.q[1]);
        const hh = a[1] - crown(m.q, yy, m.H * 1.08)[1];
        if (y <= a[1] && y >= a[1] - hh && Math.abs(x - a[0]) <= (hh * m.W) / m.H / 2) return true;
      }
    }
    return false;
  }
  function townAt(x, y) {
    const name = label.townAt(x, y);
    if (name) return name;
    const m = markAt(x, y);
    if (m) return m.town;
    const own = townBy(hover);
    if (own && covers(own, x, y)) return own;
    const q = treeAt(x, y);
    if (q) return q.t;
    shoot(x, y);
    return ray.intersectObjects(W.towns.map((t) => t.mesh))[0]?.object.userData.town || null;
  }

  /* ---------- touch and mouse, on the whole forest ---------- */
  /* a shove: the town jumps, its trees ripple away from the point and its cows look up, or run */
  function shove(t, x, y, amount, jump, run) {
    if (calm()) return;
    const u = t.uniforms[0];
    const p = x === undefined ? null : onLand(t, x, y);
    u.kick.value = 0;
    u.amp.value = amount;
    anim[t.i].v += jump;
    u.from.value.set(p ? p.x : t.c[0], p ? p.z : t.c[1]);
    for (const h of W.herds) if (h.town === t) h.life.startle([u.from.value.x, u.from.value.y], run);
  }
  function point(t, x, y) {
    const slug = t?.slug || null;
    if (slug === hover) return;
    hover = slug;
    hoverAt = now;
    if (t) shove(t, x, y, S.hoverTrees, S.hoverKick, false);
  }
  function choose(t, x, y) {
    host.onTown(t.slug, { x, y });
  }
  /* this is a picture to choose from, not a map to read, so it only goes a little closer than the framed view.
     Push on past that and you go into the town you are over */
  let push = 0;
  let pushAt = 0;
  let rest = false;
  function zoom(k, x, y) {
    const t0 = performance.now();
    if (t0 - pushAt > 350) {
      push = 0;
      rest = false;
    }
    pushAt = t0;
    if (rest) return;
    const near = room * 0.72;
    const want = to.dist * k;
    to.dist = clamp(want, near, room * 1.12);
    if (k >= 1 || want >= near) {
      push = 0;
      return;
    }
    push += Math.log(near / want);
    if (push <= 0.4) return;
    push = 0;
    rest = true;
    const t = townAt(x, y);
    if (t) choose(t, x, y);
  }

  const fingers = new Map();
  let travelled = 0;
  let pinch = 0;
  let caught = null;
  const live = () => shown === 1 && !dive.on;
  const cursor = (c) => {
    canvas.style.cursor = c;
  };
  const listeners = {
    pointerdown(e) {
      if (!live()) return;
      const [x, y] = [e.offsetX, e.offsetY];
      const early = introT < OPENING.length / 2;
      skip();
      canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, [x, y]);
      if (fingers.size === 1) travelled = early ? 99 : 0;
      pinch = 0;
      const t = !early && fingers.size === 1 ? townAt(x, y) : null;
      press = t?.slug || null;
      if (t) shove(t, x, y, S.trees * 0.29, 0, false);
    },
    pointermove(e) {
      if (!live()) return;
      const [x, y] = [e.offsetX, e.offsetY];
      const was = fingers.get(e.pointerId);
      if (!was) {
        if (e.pointerType !== 'mouse') return;
        /* a building that has just grown keeps hold until the pointer has really moved */
        if (one && caught && Math.hypot(x - caught[0], y - caught[1]) < 14) return;
        const before = one;
        const t = townAt(x, y);
        point(t, x, y);
        one = label.townAt(x, y) ? null : markAt(x, y) || cowAt(x, y);
        if (one !== before) caught = one ? [x, y] : null;
        cursor(t ? 'pointer' : 'grab');
        return;
      }
      fingers.set(e.pointerId, [x, y]);
      const dx = x - was[0];
      const dy = y - was[1];
      travelled += Math.abs(dx) + Math.abs(dy);
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        press = null;
        if (pinch) zoom(pinch / d, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        pinch = d;
        const per = (2 * view.dist * Math.tan((cam.fov * Math.PI) / 360)) / size().h / 2;
        const mx = dx * per;
        const my = (dy * per) / Math.sin(view.pitch);
        to.x -= mx * Math.cos(view.yaw) + my * Math.sin(view.yaw);
        to.z -= -mx * Math.sin(view.yaw) + my * Math.cos(view.yaw);
      } else if (travelled >= 12) {
        press = null;
        to.yaw -= dx * 0.006;
        to.pitch = clamp(to.pitch + dy * 0.004, 0.5, 1.25);
        cursor('grabbing');
      }
    },
    pointerup(e) {
      if (!fingers.delete(e.pointerId)) return;
      press = null;
      if (e.pointerType !== 'mouse') hover = null;
      if (!live() || e.type !== 'pointerup' || travelled >= 12) return;
      /* anywhere on a town, its buildings and cows included, opens the town; they open their own pages from there */
      const t = townAt(e.offsetX, e.offsetY);
      if (t) choose(t, e.offsetX, e.offsetY);
    },
    pointerleave() {
      if (live()) hover = one = caught = null;
    },
    wheel(e) {
      e.preventDefault();
      if (live()) zoom(Math.exp(clamp(e.deltaY * (e.deltaMode ? 18 : 1), -160, 160) * (e.ctrlKey ? 0.008 : 0.0014)), e.offsetX, e.offsetY);
    },
  };
  listeners.pointercancel = listeners.pointerup;
  for (const [n, f] of Object.entries(listeners)) canvas.addEventListener(n, f, { passive: n !== 'wheel' });

  const glass = (on) => {
    canvas.style.pointerEvents = on ? 'none' : 'auto';
    if (on) cursor('');
    hover = press = one = caught = null;
    fingers.clear();
  };
  function reset() {
    opening = null;
    introT = 1e9;
    label.clear();
    finish(false);
  }

  return {
    layout,
    slugs: W.towns.map((t) => t.slug),
    get visible() {
      return shown > 0 || fade > 0;
    },
    /* the app's own map is wholly hidden, so it need not be drawn */
    get covering() {
      return shown === 1 && fade === 1 && (!dive.on || dive.back);
    },
    open({ animate = false } = {}) {
      reset();
      dive.stop();
      glass(false);
      standHere();
      frame();
      shown = 1;
      const map = animate && !calm() ? dive.copy() : null;
      if (!map) {
        Object.assign(view, to);
        return Promise.resolve(true);
      }
      /* the first frame is exactly what the app is showing */
      opening = { map, view: dive.above(map) };
      Object.assign(view, opening.view);
      introT = 0;
      fade = 1;
      for (const m of W.marks) Object.assign(m, { pop: 0, speed: 0 });
      return new Promise((r) => {
        finished = r;
      });
    },
    enter({ kind = 'town', slug, id, x, y }) {
      reset();
      let t = kind === 'town' ? townBy(slug) : null;
      let mark = null;
      if (kind === 'place') mark = W.marks.find((m) => m.id === id || m.link === id) || null;
      if (kind === 'cow')
        mark = W.herds.flatMap((h) => h.life.cows.map((cow) => ({ cow, herd: h }))).find((c) => c.cow.serial === id) || null;
      if (mark) t = mark.town || mark.herd.town;
      const place = kind !== 'town';
      const done = new Promise((r) => {
        finished = r;
      });
      /* already over the app's map: it moves by itself, and what stood here shrinks towards its pin and goes */
      if (place && (dive.clear || !shown)) {
        if (dive.clear && mark?.mesh) dive.focus(mark);
        shown = 0;
        glass(true);
        if (!fade) finish(true);
        return done;
      }
      if (dive.back) dive.stop();
      glass(true);
      if (!shown) {
        shown = 1;
        dive.stand(slug);
        finish(true);
        return done;
      }
      const hitAt = t && x !== undefined ? onLand(t, x, y) : null;
      if (t) shove(t, x, y, S.trees, S.kick, true);
      const from = hitAt ? [hitAt.x, hitAt.z] : mark?.p || t?.c || [view.x, view.z];
      dive.go({ slug: t?.slug || null, mark, away: place || !t, from });
      return done;
    },
    leave() {
      if (!dive.on || dive.back) return Promise.resolve(false);
      reset();
      standHere();
      shown = 1;
      fade = 1;
      canvas.style.pointerEvents = 'auto';
      const done = new Promise((r) => {
        finished = r;
      });
      dive.home();
      return done;
    },
    companion(slug) {
      if (slug && dive.on && !dive.back && dive.slug === slug && shown) return;
      reset();
      glass(true);
      if (!slug || !townBy(slug)) {
        shown = 0;
        return;
      }
      fade = 0;
      shown = 1;
      dive.stand(slug);
      Object.assign(view, dive.above(host.viewport()));
      for (const m of W.marks) if (m.t === slug) Object.assign(m, { pop: kept(m, dive.k), speed: 0, k: 0 });
    },
    hit(x, y) {
      if (!dive.clear || !shown) return null;
      const m = markAt(x, y);
      if (m) return { kind: 'place', link: m.link, id: m.id };
      const c = cowAt(x, y);
      return c ? { kind: 'cow', serial: c.cow.serial } : null;
    },
    hover(x, y) {
      one = x === null || x === undefined || !dive.clear ? null : markAt(x, y) || cowAt(x, y);
    },
    painted() {
      dive.painted();
      repinned = true;
      /* the app's map has just moved: move with it in this same frame, not the next */
      if (!dive.clear || !shown) return;
      Object.assign(view, dive.above(host.viewport()));
      if ([view.x, view.z, view.dist].join() === seen) return;
      step(0);
    },
    resized() {
      label.forget();
      if (!shown) return;
      const { dist, yaw } = to;
      const zoomed = dist / room;
      frame(yaw);
      to.dist = room * clamp(zoomed, 0.72, 1.12);
      if (!dive.on && !opening) Object.assign(view, to);
    },
    /* over the app's map half the frames will do, for the cows and the wind */
    get idle() {
      return dive.clear && !one && fade === shown;
    },
    step,
    treeSpots: () => {
      const t = townBy(dive.slug);
      if (!t || !dive.clear) return [];
      const stay = t.trees.geometry.attributes.stay;
      return t.wood.flatMap((v, i) => (stay.getX(i) > 0.02 ? [treeBox(t, v, stay.getX(i))] : []));
    },
    markSpots: () => W.marks.map((m) => ({ id: m.id, t: m.t, at: pr(m.q[0], 0, m.q[1]), true: m.p })),
    destroy() {
      for (const [n, f] of Object.entries(listeners)) canvas.removeEventListener(n, f);
      finish(false);
      dive.dispose();
      const gone = new Set();
      scene.traverse((o) => {
        if (o.geometry) gone.add(o.geometry);
        if (o.isInstancedMesh) gone.add(o);
        for (const m of [].concat(o.material || [])) {
          gone.add(m);
          for (const v of [m.map, ...Object.values(m.uniforms || {}).map((u) => u.value)])
            if (v?.isTexture && !Object.values(tex).includes(v)) gone.add(v);
        }
        o.shadow?.dispose?.();
      });
      gone.add(grain);
      for (const v of gone) v.dispose();
    },
  };
}
