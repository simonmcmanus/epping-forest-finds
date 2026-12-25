/* The 3D map itself: one scene, one camera, and what a pointer does to them. index.js starts it and runs its frames.
   A town's own trees, buildings and cows are all that its page needs. The whole forest is made when /places/ asks for it
   (forest()), in short pieces, so the page never stops. */
import * as T from 'three';
import SIZES from 'places-map:pictures';
import { DEPTH, GH, YAW, CAR } from './constants.js';
import { OPENING, S } from './settings.js';
import { buildWorld } from './world.js';
import { herdKey, herds } from './cows.js';
import { meadows } from './meadows.js';
import { cliffPaint, ground } from './ground.js';
import { banks, build, country, HAZE, land3d, lights, pasture, standing } from './scenery.js';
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
/* ms between frames: 0 is every one the display has. At rest half are enough, and over the app's map fewer still once
   it has been left alone for a while */
const REST = 33;
const QUIET = 100;
const QUIET_AFTER = 4000;
/* with no more than this many pixels of it showing, it stands still */
const STRIP = 40;
/* how long a town page is up before the memory that only the forest needs goes back */
const RELEASE = 15000;
/* pixels to a map unit in the ground painting: sharp in the forest, and a small one that is kept all the time.
   The sharp one comes up through the small one over this long, in seconds */
const GROUND = [15, 20];
const GROUND_SMALL = 5;
const SHARPEN = 0.4;
/* how long the app's map has been still before its pins are looked at, in ms */
const PINNED = 120;

const ignore = () => {};

export function start({ host, R, canvas, over, art, size, turn, wake }) {
  const W = buildWorld();
  const g = over.getContext('2d');
  /* asked many times a frame, so the reader's setting is only looked up a few times a second */
  let quiet = false;
  let askedAt = -1e9;
  const calm = () => {
    const t = performance.now();
    if (Math.abs(t - askedAt) > 250) {
      askedAt = t;
      quiet = !!host.calm();
    }
    return quiet;
  };
  const phone = () => size().w < 800;
  const aniso = Math.min(8, R.capabilities.getMaxAnisotropy());
  const night = { value: host.dark() ? 1 : 0 };
  const cutNight = { value: night.value };
  const townBy = (slug) => W.towns.find((t) => t.slug === slug) || null;

  /* how long nothing has moved but the cows, the trains and the wind, in ms */
  let rested = 0;
  const changed = () => {
    rested = 0;
    wake();
  };

  /* ---------- the scene ---------- */
  const scene = new T.Scene();
  scene.fog = new T.Fog(HAZE[0], 1, 2);
  const cam = new T.PerspectiveCamera(24, 1, 1, 1400);
  cam.rotation.order = 'YXZ';
  const probe = cam.clone();
  const groups = W.towns.map(() => new T.Group());
  scene.add(...groups);
  const links = new T.Group();
  links.visible = false;
  scene.add(links);
  const anim = W.towns.map(() => ({ y: 0, v: 0, dim: 0, glow: 0, top: null }));
  const heightOf = (t) => anim[t.i].y;
  const windy = [];
  const paints = [];
  /* `stale`: some of the land has moved, so its shadows have to be drawn again */
  const land = { stale: true, full: null, small: null, wanted: false, painting: false, sharp: { map: { value: null }, share: { value: 0 } } };

  /* ---------- the cows: where they are now, and the clearings they stand in ---------- */
  const { clearing, stands } = meadows(W);
  let herded = null;
  let herding = false;
  let herdsMissed = false;
  let herdsDue = 0;
  let herdsAt = -1e9;
  const seen = () => herds(host.cows(), { xy, distLine, towns: W.towns, townOf: W.townOf });
  /* the trees and houses that are in a herd's way go, and those of an old one come back */
  function clearFor(list) {
    for (const t of W.towns) {
      const own = list.filter((h) => h.town === t);
      const free = (q, h) => !own.length || stands(own, q.x, q.y, h);
      for (const q of t.wood) {
        q.goal = free(q, q.h) ? 1 : 0;
        if (!fade) q.up = q.goal;
      }
      let moved = false;
      for (const q of t.homes) {
        const up = free(q, 1.4);
        moved ||= up !== q.up;
        q.up = up;
      }
      if (moved) build(t);
      t.meadows?.forEach((m, i) => (own[i] ? m.set(own[i].q[0], own[i].q[1], own[i].R + 1.5, 1) : m.set(0, 0, 1, 0)));
      t.changing = !!t.trees;
    }
    land.stale = true;
  }
  function letGo(h) {
    groups[h.town.i].remove(h.mesh, h.shade);
    h.mesh.geometry.dispose();
    h.mesh.material.dispose();
    h.shade.dispose();
  }
  /* the cows' own service often answers after the map is up: the herds then change places where they stand */
  async function graziers() {
    if (herding) {
      herdsMissed = true;
      return;
    }
    herdsAt = performance.now();
    const list = seen();
    const key = herdKey(list);
    if (key === herded) return;
    herding = true;
    try {
      const placed = [];
      for (const h of list) {
        if (clearing(h)) placed.push(h);
        await turn();
      }
      if (placed.length) await art.load(['cows']);
      for (const h of placed) {
        pasture(h, { art, group: groups[h.town.i], night: cutNight });
        await turn();
      }
      herded = key;
      /* out of sight they simply change places; in sight the old ones shrink away as the new ones grow */
      for (const h of W.herds) h.going = true;
      if (!fade) W.herds.splice(0).forEach(letGo);
      W.herds.push(...placed);
      if (!fade) for (const h of placed) h.there = 1;
      clearFor(placed);
      changed();
    } finally {
      herding = false;
      if (herdsMissed) checkHerds();
      herdsMissed = false;
    }
  }
  /* once a second at most, however often the app paints */
  function checkHerds() {
    if (herdsDue || (herded === null && !herding)) return;
    herdsDue = setTimeout(() => {
      herdsDue = 0;
      graziers().catch(ignore);
    }, Math.max(0, herdsAt + 1000 - performance.now()));
  }

  /* ---------- what has been made so far ---------- */
  const raised = new Map();
  function plant(t) {
    /* there already if a picture did not arrive the last time */
    if (t.trees) return;
    standing(t, { W, art, sizes: SIZES, group: groups[t.i], night: cutNight });
    windy.push(t.uniforms[0].time);
    t.changing = true;
  }
  function raise(t) {
    if (!raised.has(t)) {
      const work = async () => {
        plant(t);
        await turn();
        await art.load(['trees', ...t.marks.map((m) => m.id)]);
        await turn();
        await R.compileAsync(groups[t.i], cam, scene);
        t.ready = true;
      };
      raised.set(
        t,
        work().catch((error) => {
          raised.delete(t);
          throw error;
        }),
      );
    }
    return raised.get(t);
  }
  let first = null;
  const cattle = () => (first ||= graziers().catch((error) => {
    first = null;
    throw error;
  }));
  async function town(slug) {
    const t = townBy(slug);
    if (!t) throw new Error(`The 3D map has no land for ${slug}`);
    await Promise.all([raise(t), cattle()]);
  }

  /* everything that only the forest view has: null until all of it is there */
  let wood = null;
  async function forest() {
    land.wanted = true;
    /* on their way while the trees are put in the ground */
    art.load(['trees', ...W.marks.map((m) => m.id)]).catch(ignore);
    for (const t of W.towns) {
      plant(t);
      await turn();
    }
    await Promise.all([...W.towns.map(raise), cattle()]);
    const lamp = lights(scene, phone());
    lamp.set(night.value);
    const beyond = await country(scene, aniso, turn);
    const grain = texture(await noise(256, 6, 21, 96, 160, turn), aniso);
    grain.wrapS = grain.wrapT = T.RepeatWrapping;
    grain.colorSpace = T.NoColorSpace;
    const cliff = texture(cliffPaint(), aniso);
    cliff.wrapS = T.RepeatWrapping;
    paints.push(grain, cliff);
    await turn();
    land.small = land.sharp.map.value = await paint(GROUND_SMALL);
    await land3d({ W, groups, small: land.small, sharp: land.sharp, cliff, grain, turn });
    const rails = await railway({ W, groups, links, shift, depth: DEPTH, aniso, rnd, lane: CAR.lane, turn });
    const { ends, puffs } = banks({ scene, W, groups, aniso, night: cutNight });
    await turn();
    const liftAt = (p) => {
      const t = W.townOf(p);
      return t ? heightOf(t) : 0;
    };
    const fleet = await trains({ W, scene, aniso, night, liftAt, turn });
    const you = youMarker({ aniso, calm, font, pr, cam, lean, things });
    scene.add(you.root);
    const label = names({
      g,
      W,
      ends,
      cam,
      /* one of its own: it is kept pointed at the resting view between pieces of work */
      probe: cam.clone(),
      aim,
      pr,
      to,
      view,
      off,
      size,
      free: area,
      phone,
      calm,
      heightOf,
      dark: () => host.dark(),
      trainNear: fleet.near,
      pointed: () => (dive.on ? null : hover || press),
    });
    windy.push(...puffs.map((c) => c.material.uniforms.time));
    clearFor(W.herds.filter((h) => !h.going));
    /* onto the graphics card one a frame, and then the first drawing of each piece, one pixel wide and never shown */
    for (const t of [...beyond.textures, grain, cliff, ...rails.textures, puffs[0].material.uniforms.map.value, ...fleet.textures, ...you.textures]) {
      await turn(true);
      R.initTexture(t);
    }
    if (land.wanted) await sharpen();
    for (const part of scene.children.filter((o) => !o.isLight)) {
      for (const o of part.children.length ? part.children : [part]) {
        await R.compileAsync(o, cam, scene);
        await turn();
      }
      await turn(true);
      warm(part);
    }
    wood = { lamp, beyond, rails, puffs, fleet, you, label, ends };
    nightWas = -1;
    /* the reader went on into a town while it was being made */
    if (dive.clear) letLandGo();
  }
  function warm(part) {
    const was = [];
    const set = (o, on) => {
      was.push([o, o.visible]);
      o.visible = on;
    };
    for (const o of scene.children) if (!o.isLight) set(o, o === part);
    for (const o of part.children) set(o, true);
    aim(cam, view);
    const { w, h } = size();
    R.setViewport(0, 0, 1, 1);
    R.shadowMap.needsUpdate = true;
    try {
      R.render(scene, cam);
    } finally {
      R.setViewport(0, 0, w, h);
      for (const [o, on] of was.reverse()) o.visible = on;
    }
    land.stale = true;
    /* a town page's own picture goes straight back over it */
    wake(true);
  }
  /* what can stand in front of "You" */
  const things = () => [
    ...W.towns.flatMap((t) => t.wood.map((q) => ({ x: q.x, z: q.y, h: () => q.h * q.up, w: () => q.w * q.up, lift: () => heightOf(t) }))),
    ...W.marks.map((m) => ({
      x: m.stand[0],
      z: m.stand[1],
      h: () => m.H * Math.max(m.pop, 0.01),
      w: () => m.W * Math.max(m.pop, 0.01) * 1.25,
      lift: () => heightOf(m.town),
    })),
  ];

  /* ---------- the ground's painting ---------- */
  /* painted a strip at a time straight into the graphics card's memory */
  async function paint(scale) {
    let t = null;
    const at = new T.Vector2();
    await ground(W, Math.min(scale, R.capabilities.maxTextureSize / GH), turn, (strip, top, width, height) => {
      if (!t) {
        t = new T.DataTexture(null, width, height);
        t.source.dataReady = false;
        Object.assign(t, {
          colorSpace: T.SRGBColorSpace,
          anisotropy: aniso,
          flipY: true,
          minFilter: T.LinearMipmapLinearFilter,
          magFilter: T.LinearFilter,
          generateMipmaps: true,
          needsUpdate: true,
        });
        R.initTexture(t);
      }
      /* the smaller copies of it are made once, when it is whole */
      t.generateMipmaps = top + strip.height >= height;
      R.copyTextureToTexture(new T.CanvasTexture(strip), t, null, at.set(0, height - top - strip.height));
    });
    return t;
  }
  async function sharpen() {
    if (land.full || land.painting) return;
    land.painting = true;
    try {
      const full = await paint(GROUND[phone() ? 0 : 1]);
      if (!land.wanted) {
        full.dispose();
        return;
      }
      land.full = land.sharp.map.value = full;
      land.sharp.share.value = shown && wood && !dive.clear ? 0 : 1;
      changed();
    } finally {
      land.painting = false;
    }
  }
  /* a town page shows none of the land: what only the forest needs goes back while that is all there is */
  let releasing = 0;
  function letLandGo() {
    clearTimeout(releasing);
    releasing = setTimeout(() => {
      if (dive.clear) release();
    }, RELEASE);
  }
  function release() {
    land.wanted = false;
    if (land.full) {
      land.sharp.map.value = land.small;
      land.sharp.share.value = 0;
      land.full.dispose();
      land.full = null;
    }
    wood?.lamp.release();
    land.stale = true;
  }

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
  /* from the middle of the screen to the middle of its clear part, and as much of that as is drawn now */
  const middle = () => {
    const { w, h } = size();
    const a = area();
    return { x: w / 2 - a.x - a.w / 2, y: h / 2 - a.y - a.h / 2 };
  };
  const off = { x: 0, y: 0 };
  function aim(c, v, m = middle()) {
    const { w, h } = size();
    const cosP = v.pitch >= Math.PI / 2 ? 0 : Math.cos(v.pitch);
    c.position.set(v.x + Math.sin(v.yaw) * cosP * v.dist, Math.sin(v.pitch) * v.dist, v.z + Math.cos(v.yaw) * cosP * v.dist);
    c.rotation.set(-v.pitch, v.yaw, 0);
    c.aspect = w / h;
    c.setViewOffset(w, h, m.x * v.free, m.y * v.free, w, h);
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
    ...wood.ends.filter((e) => !e.small).map((e) => [e.p[0], 0, e.p[1] + 2]),
  ];
  let room = 300;
  /* on a wide map the names need room at the sides; on a narrow one the land comes first */
  function frame(yaw = YAW) {
    Object.assign(to, fit(edges(), yaw, S.tilt + (phone() ? 0.08 : 0), area().w < 560 ? [0.98, 0.97] : [0.62, 0.94]));
    room = to.dist;
    wood.label.forget();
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

  /* the town to go into once the move back to the forest is out of the way */
  let after = null;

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
    /* on a town page the scene stays, as glass */
    landed() {
      letLandGo();
      finish(true);
    },
    left() {
      wood.label.forget();
      finish(true);
    },
  });
  function standHere() {
    const { you } = wood;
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
  const show = (o, on) => {
    if (o.visible !== on) o.visible = on;
  };
  const opacity = (el, v) => {
    if (el.shownAt === v) return;
    el.shownAt = v;
    el.style.opacity = v;
  };
  const PARTS = ['x', 'z', 'yaw', 'pitch', 'free'];
  function openingStep(ms) {
    introT += ms;
    const { rails, puffs, fleet } = wood;
    const K = OPENING.length / 5200;
    const p = (a, b) => smooth(a * K, b * K, introT);
    const early = introT < OPENING.length;
    const there = dive.on ? 1 - dive.gone : 1;
    for (const t of W.towns) t.uniforms[0].seed.value = (introT - landAt(t)) / 1000;
    const rise = -DEPTH * 1.6 * (1 - p(2300, 3100));
    if (links.position.y !== rise) land.stale = true;
    links.position.y = rise;
    show(links, introT > 2300 * K && there > 0.01);
    for (const c of puffs) {
      c.material.uniforms.op.value = p(2700, 3500) * there;
      show(c, c.material.uniforms.op.value > 0);
    }
    fleet.place((k) => p(3000 + k * 130, 3400 + k * 130) * there);
    let flat = 0;
    if (early && opening) {
      flat = 1 - smooth(...OPENING.sheet, introT);
      const e = smooth(...OPENING.camera, introT);
      dive.lay(opening.map, { op: flat, reach: 1e6, edge: smooth(0, 500, introT) });
      const from = opening.view;
      for (const k of PARTS) view[k] = lerp(from[k], to[k], e);
      view.dist = from.dist * Math.pow(to.dist / from.dist, e);
    } else if (opening) {
      opening = null;
      if (!dive.on) dive.hide();
      finish(true);
    }
    rails.fade(Math.min(1 - flat, there));
    opacity(over, p(3700, 4500) * dive.names * fade);
  }

  /* ---------- moving things ---------- */
  const matrix = new T.Matrix4();
  /* how much of a town's own things is there: all of it on its own page, going as another town's page comes */
  const present = (t) => (!dive.on ? 0 : dive.clear ? t.here || 0 : t.slug === dive.slug ? 1 : 0);
  const toward = (v, goal, dt) => (calm() || !fade ? goal : clamp(v + Math.sign(goal - v) * (dt / FADE), Math.min(v, goal), Math.max(v, goal)));
  function graze(dt, k) {
    let done = false;
    for (const h of W.herds) {
      h.there = toward(h.there, h.going ? 0 : 1, dt);
      done ||= h.going && !h.there;
      const own = present(h.town);
      const e = own ? dive.settled : 0;
      const scale = (!dive.on ? 1 : own ? lerp(1, COW[phone() ? 0 : 1] / (h.H * k), e) * own : 1 - dive.gone) * h.there;
      const on = scale > 0.01 && (dive.clear || introT > landAt(h.town));
      show(h.mesh, on);
      show(h.shade, on && (dive.clear || introT > landAt(h.town) + 760));
      if (!on) continue;
      if (!calm()) h.life.step(dt, view.yaw);
      h.dx = (h.c[0] - h.q[0]) * e;
      h.dy = (h.c[1] - h.q[1]) * e;
      h.scale = scale;
      const { at, cell, more } = h.mesh.geometry.attributes;
      const n = h.life.cows.length;
      for (let i = 0; i < n; i++) {
        const c = h.life.cows[i];
        const mine = one?.cow === c;
        if (mine) {
          c.do = 'look';
          c.left = 0.7;
          c.to = null;
          c.frame = 8;
        }
        c.big = calm() ? (mine ? 1.7 : 1) : lerp(c.big || 1, mine ? 1.7 : 1, 1 - Math.exp(-14 * dt));
        const H = h.H * c.k * c.big * scale;
        at.setXYZW(i, c.x + h.dx, -0.03, c.y + h.dy, H);
        more.setXYZ(i, (H * 4) / 3, c.tone, c.face);
        cell.setXYZW(i, (c.frame % 4) / 4, 1 - (Math.floor(c.frame / 4) + 1) / 3, 0.25, 1 / 3);
        h.shade.setMatrixAt(i, matrix.makeScale(H * 0.52, 1, H * 0.2).setPosition(c.x + h.dx + 0.1 * scale, 0.07, c.y + h.dy - 0.02 * scale));
      }
      at.needsUpdate = more.needsUpdate = cell.needsUpdate = h.shade.instanceMatrix.needsUpdate = true;
      h.mesh.geometry.instanceCount = h.shade.count = n;
      const u = h.mesh.material.uniforms;
      const q = h.town.uniforms[0];
      for (const key of LIKE) u[key].value = q[key].value;
      u.away.value = e;
      u.from.value.copy(q.from.value);
    }
    if (!done) return;
    W.herds.filter((h) => h.going && !h.there).forEach(letGo);
    W.herds = W.herds.filter((h) => !h.going || h.there);
  }
  /* a herd ripples, dims and leans with the trees round it */
  const LIKE = ['kick', 'amp', 'seed', 'dim', 'lean'];
  /* trees going from, or coming back to, where a herd stands */
  function regrow(dt) {
    for (const t of W.towns) {
      if (!t.changing || !t.trees) continue;
      const { at, more } = t.trees.geometry.attributes;
      t.changing = false;
      t.wood.forEach((q, i) => {
        q.up = toward(q.up, q.goal, dt);
        if (q.up !== q.goal) t.changing = true;
        at.array[i * 4 + 1] = q.z0 * q.up;
        at.array[i * 4 + 3] = q.h * q.up;
        more.array[i * 3] = q.w * q.up;
      });
      at.needsUpdate = more.needsUpdate = true;
    }
  }

  const damp = (stiff, bounce) => 2 * Math.sqrt(stiff) * (1 - bounce / 100);
  const townDamp = damp(S.townStiff, S.townBounce);
  const markDamp = damp(S.markStiff, S.markBounce);
  /* how lively the liveliest thing on the land still is */
  let stir = 0;
  function lifting(dt) {
    const f = calm() ? 1 : 1 - Math.pow(0.012, dt);
    const chosen = dive.slug;
    W.towns.forEach((t, i) => {
      const a = anim[i];
      const mine = chosen === t.slug;
      const was = a.y;
      const goal = (mine && dive.up ? S.lift : dive.on ? 0 : hover === t.slug ? S.hoverLift : 0) - (press === t.slug ? S.press : 0);
      if (!dive.on || dive.up) a.top = null;
      if (calm()) a.y = goal;
      else if (dive.on && !(dive.up && mine)) {
        a.v = 0;
        if (mine && !dive.back) {
          a.top ??= a.y / Math.max(dive.fall, 0.3);
          a.y = a.top * dive.fall;
        } else a.y += (goal - a.y) * (1 - Math.exp(-9 * dt));
      } else {
        for (let n = 0; n < 4; n++) {
          a.v += (((goal - a.y) * S.townStiff - a.v * townDamp) * dt) / 4;
          a.y += (a.v * dt) / 4;
        }
      }
      if (Math.abs(a.v) + Math.abs(goal - a.y) < 0.004) {
        a.y = goal;
        a.v = 0;
      }
      if (a.y !== was) land.stale = true;
      stir = Math.max(stir, Math.abs(a.v), Math.abs(goal - a.y));
      a.dim += ((dive.on ? (mine ? 0 : S.dim) : hover && hover !== t.slug ? S.hoverDim : 0) - a.dim) * f;
      a.glow = lerp(a.glow, !dive.on && (hover === t.slug || press === t.slug) ? 1 : 0, f);
      const [turf, side] = t.mesh.material;
      turf.emissive.setRGB(0.13 * a.glow, 0.12 * a.glow, 0.03 * a.glow).multiplyScalar(1 - night.value * 0.55);
      side.emissive.setRGB(0.1 * a.glow, 0.07 * a.glow, 0.03 * a.glow).multiplyScalar(1 - night.value * 0.55);
      const c = 1 - a.dim * 0.24;
      turf.color.setScalar(c);
      side.color.setScalar(c);
      groups[i].position.y = a.y;
      for (const u of t.uniforms) u.dim.value = Math.min(0.92, a.dim * 0.55);
    });
  }
  /* the size a monument keeps over the app's map */
  const kept = (m, k) => (MONUMENT[phone() ? 0 : 1] * Math.sqrt(m.H / 10.4)) / (m.H * k);
  function growing(dt, k) {
    for (const m of W.marks) {
      if (!m.mesh) continue;
      const mine = m.t === dive.slug;
      /* over the app's map there are only this town's, and those still going from the page before */
      const e = present(m.town) ? dive.settled : 0;
      if (dive.clear && !e) {
        show(m.mesh, false);
        continue;
      }
      const order = m.order;
      const hop = dive.up && mine && dive.age * 1000 > order * 70;
      const size1 = mine && dive.on ? kept(m, k) : 1;
      let goal = 1;
      if (!dive.clear && introT < landAt(m.town) + OPENING.marks) goal = 0;
      else if (hop) goal = S.pop;
      else if (dive.on && !dive.up)
        goal = !mine || (dive.mark && dive.mark !== m) ? 0 : size1 * (m === dive.mark ? 0.35 : m === one ? 1.6 : 1);
      else if (m === one) goal = S.hoverOne;
      else if (hover === m.t && now - hoverAt > order * S.hoverGap) goal = S.hoverPop;
      if (hop && !m.out) {
        m.out = true;
        if (!calm()) wood.label.burst(m, now);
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
      if (Math.abs(m.speed) + Math.abs(goal - m.pop) < 0.002 * size1) {
        m.pop = goal;
        m.speed = 0;
      }
      /* over the app's map, where they are small, until it is within a pixel */
      const much = dive.clear ? (m.H * k) / 50 : m.H;
      stir = Math.max(stir, Math.abs(m.speed) * much * (dive.clear ? 0.2 : 1), Math.abs(goal - m.pop) * much);
      m.q[0] = lerp(m.stand[0], m.p[0], e);
      m.q[1] = lerp(m.stand[1], m.p[1], e);
      m.mesh.geometry.attributes.at.setXYZW(0, m.q[0], -m.H * 0.012 * (1 - e), m.q[1], m.H);
      m.mesh.geometry.attributes.at.needsUpdate = true;
      m.mesh.position.y = Math.max(0, m.pop - 1) * 1.1 * (1 - e);
      const u = m.mesh.material.uniforms;
      u.pop.value = Math.max(0, m.pop);
      u.give.value = clamp((m.speed * 0.045 * S.squash) / Math.max(size1, 0.02), -0.12 * S.squash, 0.16 * S.squash);
      u.lean.value = lean();
      u.away.value = e;
      show(m.mesh, m.pop > 0.003);
    }
  }

  /* over the app's map only the trees in real woodland stay, and none in front of a building or over one of the app's
     own pins. Those under a pin shrink away, and grow back when it has gone */
  function thin(t, k) {
    const gap = (phone() ? 15 : 24) / k;
    const mine = W.marks.filter((m) => m.t === t.slug);
    const first = !t.base;
    t.base = t.wood.map((v) => {
      const hides = mine.some((m) => Math.abs(m.p[0] - v.x) < gap && v.y > m.p[1] - gap * 0.4 && v.y < m.p[1] + gap);
      return v.wood && !v.side && !v.bush && !hides ? 1 : 0;
    });
    t.thinned = k;
    t.pins = '';
    if (first || !fade) underPins(t, true);
    else {
      stay(t);
      heed(true);
    }
  }
  /* which trees are to be there; `now`: with nothing to be seen of it */
  function stay(t, now) {
    t.goal = t.base.map((v, i) => (v && !t.under?.[i] ? 1 : 0));
    unsettled = true;
    if (!now) return;
    const { stay } = t.trees.geometry.attributes;
    stay.array.set(t.goal);
    stay.needsUpdate = true;
  }
  /* where a tree is drawn over the app's map, in screen pixels */
  function treeBox(t, v, much, at) {
    const { w: W0, h: H0 } = size();
    const size1 = much * keep(at.k) * at.k;
    const w = v.w * size1;
    const h = v.h * size1;
    return { x: W0 / 2 + (v.x - at.x) * at.k - w / 2, y: H0 / 2 + (v.y - at.z) * at.k - h, w, h };
  }
  /* how much of its size a tree keeps there */
  const keep = (k) => clamp(4.1 * 0.42 * k, TREE[phone() ? 0 : 1], TREE[2]) / (4.1 * k);
  function underPins(t, now) {
    const at = dive.above(host.viewport());
    const pins = host.pins?.() || [];
    /* the same pins on the same ground at the same zoom hide the same trees */
    const from = { x: at.x * at.k, y: at.z * at.k };
    const key = `${at.k.toFixed(3)}|${pins.map((p) => [p.x + from.x, p.y + from.y, p.w, p.h].map(Math.round)).join('|')}`;
    if (key === t.pins && !now) return;
    t.pins = key;
    t.under = t.wood.map((v, i) => {
      if (!t.base[i] || !pins.length) return false;
      const b = treeBox(t, v, 1, at);
      return pins.some((p) => b.x < p.x + p.w && b.x + b.w > p.x && b.y < p.y + p.h && b.y + b.h > p.y);
    });
    stay(t, now);
    wake();
  }
  /* the app's map has been painted. Its pins are looked at once, when it has been still for a moment */
  let unsettled = false;
  let pinsDue = 0;
  function heed(moved) {
    if (pinsDue && !moved) return;
    clearTimeout(pinsDue);
    pinsDue = setTimeout(() => {
      pinsDue = 0;
      const t = townBy(dive.slug);
      if (t?.base && !dive.back && (shown || fade)) underPins(t, !fade);
    }, PINNED);
  }
  function regrass(dt) {
    const t = townBy(dive.slug);
    if (!unsettled || !t?.goal || !dive.on) return;
    unsettled = false;
    const { stay } = t.trees.geometry.attributes;
    /* at once before anything has been seen, or for a reader who wants no movement */
    const f = calm() || !fade ? 1 : 1 - Math.exp(-12 * dt);
    t.goal.forEach((goal, i) => {
      const was = stay.array[i];
      if (was === goal) return;
      stay.array[i] = Math.abs(goal - was) < 0.02 ? goal : lerp(was, goal, f);
      unsettled ||= stay.array[i] !== goal;
      stay.needsUpdate = true;
    });
  }
  /* what stands on the land while the app's map is under it */
  function settle(dt, k) {
    const { on, slug, clear } = dive;
    const there = on ? 1 - dive.gone : 1;
    for (const t of W.towns) {
      const own = t.slug === slug;
      t.here = clear ? toward(t.here || 0, own ? 1 : 0, dt) : own ? 1 : 0;
      if (t.here > 0 && t.here < 1) stir = 1;
      const near = present(t);
      show(groups[t.i], !clear || near > 0);
      if (!t.ready || (clear && !near)) continue;
      if (own && !(t.thinned > k * 0.8 && t.thinned < k * 1.25)) thin(t, k);
      const [u] = t.uniforms;
      u.kick.value += dt;
      u.sway.value = calm() ? 0 : S.sway;
      u.away.value = near ? dive.settled : 0;
      u.lean.value = lean();
      u.grow.value = near || there;
      u.keep.value = keep(k);
      if (clear) for (const q of t.uniforms) q.dim.value = 0;
      show(t.trees, near > 0 || there > 0.01);
      /* a town page is drawn while the land is still being made behind it */
      if (!t.solid) continue;
      show(t.mesh, !clear);
      const tall = Math.max(0.001, there);
      for (const I of t.solid) {
        if (I.scale.y !== tall) land.stale = true;
        I.scale.y = tall;
        show(I, !clear && there > 0.01);
      }
    }
    if (!wood) return;
    wood.rails.show(!clear && there > 0.01);
    wood.beyond.show(!clear);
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
    if (!wood) return;
    wood.lamp.set(night.value);
    wood.beyond.light(night.value);
    wood.fleet.light();
  }
  let touched = 0;
  /* where the camera was in the last frame, and whether it had moved by then */
  let eye = '';
  let gliding = false;
  const eyeNow = () => `${view.x},${view.z},${view.dist},${view.yaw},${view.pitch},${view.free},${off.x},${off.y}`;
  function follow(dt) {
    const f = calm() ? 1 : 1 - Math.exp(-S.follow * dt);
    let left = Math.abs(to.dist - view.dist);
    for (const k of PARTS) left = Math.max(left, Math.abs(to[k] - view[k]) * (k === 'yaw' || k === 'pitch' ? 60 : 1));
    if (left < 0.02) Object.assign(view, to);
    else {
      for (const k of PARTS) view[k] += (to[k] - view[k]) * f;
      view.dist *= Math.pow(to.dist / view.dist, f);
    }
  }
  /* a panel that opens or closes takes the picture along with it */
  function centre(dt) {
    const m = middle();
    const f = calm() || !view.free ? 1 : 1 - Math.exp(-S.follow * dt);
    for (const k of ['x', 'y']) off[k] = Math.abs(m[k] - off[k]) < 0.1 ? m[k] : lerp(off[k], m[k], f);
  }
  function step(real) {
    const dt = real * S.speed;
    now += dt * 1000;
    wind += dt;
    stir = 0;
    if (after && dive.whole) onward();
    if (!dive.on && !opening) follow(dt);
    dive.step(dt);
    centre(dt);
    fade = calm() ? shown : clamp(fade + (Math.sign(shown - fade) * real) / FADE, 0, 1);
    if (Math.abs(fade - shown) < 0.001) fade = shown;
    if (!fade && !shown) {
      /* or the next time it is shown would begin with a flash of this one's last frame */
      opacity(canvas, 0);
      opacity(over, 0);
      dive.stop();
      finish(true);
      return false;
    }
    opacity(canvas, fade);
    const k = dive.on ? dive.k : 1;
    const whole = !dive.clear;
    if (whole) lifting(dt);
    settle(dt, k);
    growing(dt, k);
    regrow(dt);
    for (const u of windy) u.value = calm() ? 0 : wind;
    if (whole) {
      if (!calm() && introT > (3300 * OPENING.length) / 5200) wood.fleet.drive(dt);
      openingStep(dt * 1000);
    } else opacity(over, 0);
    graze(dt, k);
    aim(cam, view, off);
    regrass(dt);
    const { share } = land.sharp;
    if (land.full && share.value < 1) share.value = whole && !calm() ? Math.min(1, share.value + real / SHARPEN) : 1;
    gliding = eyeNow() !== eye;
    const still = !gliding && stir < 0.02;
    eye = eyeNow();
    rested = still ? rested + real * 1000 : 0;
    lighting(dt);
    scene.fog.near = view.dist * 1.12;
    scene.fog.far = view.dist * 1.75;
    if (whole) {
      const px = size().h / (2 * view.dist * Math.tan((cam.fov * Math.PI) / 360));
      wood.you.step(dt, now, px, dive.on ? 1 - dive.gone : smooth(2130, 2480, introT), still);
    }
    render(whole);
    if (whole) wood.label.draw(now, { dpr: size().sharp, labels: !dive.on, moving: !still || fingers.size > 0 });
    return true;
  }
  /* the forest is, or is about to be, what is showing: its ground is painted sharp as soon as nothing is moving */
  function refine() {
    land.wanted = true;
    sharpen().catch(ignore);
  }
  /* something is on its way from one place to another: drawn as often as the display allows */
  const moving = () =>
    fade !== shown ||
    !!after ||
    stir > 0.02 ||
    (!dive.clear && (dive.on || introT < OPENING.length || fingers.size > 0 || gliding || eyeNow() !== eye));
  /* the panel is over all of it but, at its tallest, a strip along the top */
  const covered = () => {
    const { w, h } = size();
    const i = host.insets() || {};
    return w - (i.left || 0) - (i.right || 0) < STRIP || h - (i.top || 0) - (i.bottom || 0) < STRIP;
  };
  /* ms until the next frame is wanted: null when nothing would change, or none of it can be seen */
  function gap() {
    if (moving()) return 0;
    if (covered()) return null;
    const settling =
      unsettled ||
      W.towns.some((t) => t.changing) ||
      W.herds.some((h) => h.there !== (h.going ? 0 : 1)) ||
      (!dive.clear && !!land.full && land.sharp.share.value < 1);
    /* with no movement wanted, only until everything is in its place */
    if (calm()) return settling || !rested || (!dive.clear && wood.label.lively) ? REST : null;
    return dive.clear && !settling && !one && performance.now() - touched > QUIET_AFTER ? QUIET : REST;
  }
  let seenAt = '';
  let paintedAt = '';
  const render = (whole) => {
    seenAt = dive.clear ? `${view.x},${view.z},${view.dist}` : '';
    /* a slow phone draws them again only once everything has come to rest */
    if (whole && land.stale && !(size().plain && wood.shaded && moving())) {
      R.shadowMap.needsUpdate = wood.shaded = true;
      land.stale = false;
    }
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
  const nearest = [...W.marks].sort((a, b) => b.v.Y - a.v.Y);
  function markAt(x, y) {
    const on = dive.on;
    let best = null;
    let near = 1e9;
    for (const m of nearest) {
      if (!m.mesh?.visible) continue;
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
      if (h.going || !h.mesh.visible || !h.serials.length || (dive.on && h.town.slug !== dive.slug)) continue;
      const yy = heightOf(h.town);
      for (const c of h.life.cows) {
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
    for (const town of only ? [only] : W.towns) {
      const yy = lift ?? heightOf(town);
      for (const t of town.wood) {
        if (!t.up) continue;
        const a = pr(t.x, yy, t.y);
        if (a[1] < y || a[1] <= front || Math.abs(a[0] - x) > 60) continue;
        const hh = a[1] - crown([t.x, t.y], yy, t.h)[1];
        if (y > a[1] - hh * 0.93 && Math.abs(x - a[0]) < hh * (y > a[1] - hh * 0.3 ? 0.1 : 0.3)) {
          best = t;
          front = a[1];
        }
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
    const name = wood.label.townAt(x, y);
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
  const live = () => shown === 1 && !dive.on && !!wood;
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
        one = wood.label.townAt(x, y) ? null : markAt(x, y) || cowAt(x, y);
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
  const hears = Object.entries(listeners).map(([n, f]) => [
    n,
    (e) => {
      f(e);
      changed();
    },
  ]);
  for (const [n, f] of hears) canvas.addEventListener(n, f, { passive: n !== 'wheel' });

  const glass = (on) => {
    canvas.style.pointerEvents = on ? 'none' : 'auto';
    if (on) cursor('');
    hover = press = one = caught = null;
    fingers.clear();
  };
  function reset() {
    opening = after = null;
    introT = 1e9;
    wood?.label.clear();
    finish(false);
  }
  const landing = () =>
    new Promise((r) => {
      finished = r;
    });
  function into({ slug, x, y }) {
    const t = townBy(slug);
    if (t.base) underPins(t, true);
    const hitAt = x !== undefined ? onLand(t, x, y) : null;
    shove(t, x, y, S.trees, S.kick, true);
    dive.go({ slug, from: hitAt ? [hitAt.x, hitAt.z] : t.c });
  }
  function onward() {
    const next = after;
    after = null;
    dive.stop();
    into(next);
  }

  return {
    slugs: W.towns.map((t) => t.slug),
    /* make what a screen needs: a town's own page, or with no town the whole forest */
    make: (slug) => (slug ? town(slug) : forest()),
    has: (slug) => !!wood || (!!slug && !!townBy(slug)?.ready && herded !== null),
    get visible() {
      return shown > 0 || fade > 0;
    },
    get moving() {
      return (shown > 0 || fade > 0) && moving();
    },
    /* the app's own map is wholly hidden, so it need not be drawn */
    get covering() {
      return shown === 1 && fade === 1 && !dive.clear;
    },
    touch() {
      touched = performance.now();
      rested = 0;
    },
    /* something the app knows may have changed: the cows are looked at again */
    fresh: checkHerds,
    open({ animate = false } = {}) {
      reset();
      dive.stop();
      glass(false);
      standHere();
      frame();
      Object.assign(off, middle());
      checkHerds();
      shown = 1;
      eye = '';
      refine();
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
      return landing();
    },
    enter({ slug, x, y }) {
      if (dive.on && !dive.back && dive.slug === slug && shown) return Promise.resolve(true);
      if (!shown) {
        this.companion(slug);
        return Promise.resolve(true);
      }
      reset();
      glass(true);
      const done = landing();
      if (dive.back && dive.slug === slug) dive.turn();
      else if (!dive.whole) {
        after = { slug, x, y };
        dive.hurry();
      } else {
        dive.stop();
        into({ slug, x, y });
      }
      return done;
    },
    leave() {
      if (!wood) return Promise.resolve(false);
      /* the town that was waiting for the forest to be back is let go, and the move back goes on as it was */
      if (after) {
        reset();
        glass(false);
        standHere();
        return dive.on ? landing() : Promise.resolve(true);
      }
      if (!dive.on || dive.back) return Promise.resolve(false);
      reset();
      refine();
      standHere();
      shown = fade = 1;
      canvas.style.pointerEvents = 'auto';
      const done = landing();
      dive.home();
      return done;
    },
    companion(slug) {
      if (dive.on && !dive.back && dive.slug === slug && !dive.mark && shown) return;
      const over = dive.clear && fade > 0;
      const before = dive.slug;
      reset();
      glass(true);
      checkHerds();
      shown = 1;
      /* still in sight from the page before: that one goes as this one comes, and what they share stays */
      if (over || (dive.on && !dive.back)) dive.focus({ slug, mark: null });
      else {
        fade = 0;
        dive.stand(slug);
        for (const t of W.towns) t.here = t.slug === slug ? 1 : 0;
        if (townBy(slug).base) underPins(townBy(slug), true);
      }
      Object.assign(view, dive.above(host.viewport()));
      letLandGo();
      if (over && before === slug) return;
      for (const m of W.marks) if (m.t === slug) Object.assign(m, { pop: over ? 0 : kept(m, dive.k), speed: 0, k: 0 });
    },
    /* off the screen, over the app's own next move. `link` is the page being opened: its building shrinks towards its pin */
    hide({ link } = {}) {
      reset();
      const mark = dive.clear && link ? W.marks.find((m) => m.t === dive.slug && m.link === link) : null;
      if (mark) dive.focus({ mark });
      shown = 0;
      glass(true);
      return fade ? landing() : Promise.resolve(true);
    },
    hit(x, y) {
      if (!dive.clear || !shown) return null;
      const m = markAt(x, y);
      if (m) return { kind: 'place', link: m.link, id: m.id };
      const c = cowAt(x, y);
      return c ? { kind: 'cow', serial: c.cow.serial } : null;
    },
    hover(x, y) {
      const before = one;
      one = x === null || x === undefined || !dive.clear ? null : markAt(x, y) || cowAt(x, y);
      return one !== before;
    },
    /* the app has painted its map. True when this one shows another place, so that it moves with it in the same frame */
    painted() {
      dive.painted();
      checkHerds();
      if (!dive.on || !(shown || fade)) return false;
      const at = dive.above(host.viewport());
      const where = `${at.x},${at.z},${at.dist}`;
      const moved = where !== paintedAt;
      heed(moved);
      paintedAt = where;
      if (!dive.clear) return false;
      /* in use again, even when a frame of ours came first and is there already */
      if (moved) {
        touched = performance.now();
        changed();
      }
      Object.assign(view, at);
      return where !== seenAt;
    },
    /* a panel has changed size, and the picture moves over; or the whole screen has (`screen`), and it is framed afresh */
    resized(screen) {
      if (!wood) return;
      wood.label.forget();
      if (!shown) return;
      const { dist, yaw } = to;
      const zoomed = dist / room;
      frame(yaw);
      to.dist = room * clamp(zoomed, 0.72, 1.12);
      if (!screen || dive.on || opening) return;
      Object.assign(view, to);
      Object.assign(off, middle());
    },
    gap,
    step,
    treeSpots: () => {
      const t = townBy(dive.slug);
      if (!t || !dive.clear) return [];
      const { stay } = t.trees.geometry.attributes;
      const at = dive.above(host.viewport());
      return t.wood.flatMap((v, i) => (stay.getX(i) * v.up > 0.02 ? [treeBox(t, v, stay.getX(i), at)] : []));
    },
    markSpots: () => W.marks.map((m) => ({ id: m.id, t: m.t, at: pr(m.q[0], 0, m.q[1]), true: m.p, pop: m.pop, seen: !!m.mesh?.visible })),
    /* how the move is going, for tests */
    get state() {
      return {
        p: dive.p,
        slug: dive.slug,
        back: dive.back,
        clear: dive.clear,
        moving: moving(),
        fade,
        dist: view.dist,
        /* how much of the ground's sharp painting shows */
        sharp: land.sharp.share.value,
        herds: W.herds.filter((h) => !h.going).map((h) => h.serials.length),
      };
    },
    destroy() {
      clearTimeout(releasing);
      clearTimeout(herdsDue);
      clearTimeout(pinsDue);
      for (const [n, f] of hears) canvas.removeEventListener(n, f);
      finish(false);
      dive.dispose();
      const gone = new Set(paints);
      for (const t of [land.small, land.full]) if (t) gone.add(t);
      scene.traverse((o) => {
        if (o.geometry) gone.add(o.geometry);
        if (o.isInstancedMesh) gone.add(o);
        for (const m of [].concat(o.material || [])) {
          gone.add(m);
          for (const v of [m.map, ...Object.values(m.uniforms || {}).map((u) => u.value)]) if (v?.isTexture) gone.add(v);
        }
        o.shadow?.dispose?.();
      });
      for (const v of gone) v.dispose();
    },
  };
}
