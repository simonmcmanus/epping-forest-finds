/* Running the trains: they stop at stations, keep their distance and turn round out of sight. Carriages of one kind are
   drawn together. Their shadows are flattened copies of themselves: the shadows of the land stand still, so the real
   ones need not be drawn again for every frame a train moves. */
import * as T from 'three';
import { carModel } from './carriages.js';
import { follow, pair } from './live.js';
import { yards } from './sidings.js';
import { crossover, fading, laneAt, terminalScale, thereOf } from './ends.js';
import { leader } from 'places-map:story';
import { CAR, BED, SLOPE, SHARED } from './constants.js';
import { lifted } from './rails.js';
import { CROSSINGS, halfRoad } from './bridges.js';
import { S } from './settings.js';
import { clamp, lerp } from './util.js';

const CARS = 3;
/* seconds a train is out of sight at the edge of a town that stands alone */
const AWAY = 1.6;
const LENGTH = CARS * CAR.S;
/* how much of it goes or comes in a second */
const FADE = 3;
/* how much a carriage shines by day */
const DAY = 0.42;

/* laid flat on the track along the light (scenery.js) */
const FLAT = new T.Matrix4().set(1, SLOPE[0], 0, 0, 0, 0, 0, 0, 0, SLOPE[1], 1, 0, 0, 0, 0, 1);

function tunnelled(material) {
  const was = material.onBeforeCompile;
  material.onBeforeCompile = (s, R) => {
    was?.(s, R);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 mouth;varying float inside;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n{vec4 q=modelMatrix*instanceMatrix*vec4(transformed,1.);inside=mouth.xy==vec2(0.)?-1.:dot(q.xz,mouth.xy)-mouth.z;}');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float inside;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif(inside>0.)discard;');
  };
}

export async function trains({ W, scene, aniso, night, liftAt, heightOf, turn }) {
  const fleet = [];
  const cars = { 'true-true': 0, 'true-false': 0, 'false-true': 0, 'false-false': 0 };
  for (const r of W.routes) {
    for (let i = 0; i < r.trains; i++) {
      const d = r.n === 'main' ? [r.len * 0.24, r.len * 0.66][i] : r.len * (r.n === 'wanstead' ? 0.12 : 0.35);
      const dir = r.n === 'main' && i ? -1 : 1;
      const units = Array.from({ length: CARS }, (_, k) => {
        const kind = `${r.k === 'central'}-${k === 0 || k === CARS - 1}`;
        return { kind, r, slot: cars[kind]++, x: 0, y: 0, z: 0, dx: 0, dz: 1, long: 0, wide: 0, high: 0, visible: false };
      });
      fleet.push({ r, cars: units, d, dir, lane: dir, dwell: 0, v: 0 });
    }
  }
  /* and those left standing in the yards (sidings.js), on every other track, where one is long enough: they never move, and are
     not to be tapped */
  const stabled = [];
  for (const { r, side, roads } of yards(W))
    for (const way of roads.filter((w, k) => !(k % 2) && Math.abs(w.to - w.from) >= LENGTH * 0.45 + 1)) {
      const units = Array.from({ length: CARS }, (_, k) => {
        const kind = `${r.k === 'central'}-${k === 0 || k === CARS - 1}`;
        return { kind, r, stabled: true, slot: cars[kind]++, x: 0, y: 0, z: 0, dx: 0, dz: 1, long: 0, wide: 0, high: 0, visible: false };
      });
      /* past its points, where it is straight, towards its buffers. `lane`: how far out, as a train's is counted */
      const d = (way.from + way.to) / 2 + Math.sign(way.to - way.from) * 0.8;
      stabled.push({ r, cars: units, d, dir: 1, lane: (side * way.out) / CAR.lane });
    }
  const kinds = {};
  const dark = new T.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.24, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  for (const kind of Object.keys(cars)) {
    const model = carModel(...kind.split('-').map((v) => v === 'true'), aniso);
    /* each carriage fades as it crosses the edge of the land (ends.js). Its shadow has the same shape, and fades with it */
    const there = fading(cars[kind], model.children.map((m) => m.geometry), [dark, ...model.children.flatMap((m) => m.material)]);
    /* where its line goes into a tunnel, nothing of a carriage is drawn past the mouth: [the way in, how far that is from 0, 0] */
    const mouth = new T.InstancedBufferAttribute(new Float32Array(cars[kind] * 3), 3);
    for (const g of model.children.map((m) => m.geometry)) g.setAttribute('mouth', mouth);
    for (const m of [dark, ...model.children.flatMap((m) => m.material)]) tunnelled(m);
    const parts = model.children.map((m) => new T.InstancedMesh(m.geometry, m.material, cars[kind]));
    const shade = new T.InstancedMesh(model.children[0].geometry, dark, cars[kind]);
    shade.renderOrder = 2;
    for (const m of [...parts, shade]) {
      m.frustumCulled = m.visible = false;
      scene.add(m);
    }
    kinds[kind] = { parts, shade, there, mouth };
    await turn();
  }
  const each = Object.values(kinds);
  /* the stretch of each line that a town standing alone has, and how far past it a train waits before it comes back */
  const span = (r, t) => {
    const own = r.runs.filter((s) => s.t === t);
    return own.length ? [Math.min(...own.map((s) => s.a)), Math.max(...own.map((s) => s.b))] : null;
  };
  const OFF = LENGTH / 2 + 0.6;
  const everywhere = [...fleet, ...stabled];
  let only = null;
  const over = (r, d) => {
    for (const s of r.runs) if (d >= s.a && d <= s.b) return s.t;
    return null;
  };
  const at = new T.Matrix4();
  const lay = new T.Matrix4();
  const spin = new T.Quaternion();
  const spot = new T.Vector3();
  const size = new T.Vector3();
  const tilt = new T.Euler(0, 0, 0, 'YXZ');

  /* is another train close in front, on track that they share and going the same way? The Overground's two lines only cross */
  function close(f) {
    const me = W.where(f.r, f.d);
    const ahead = W.where(f.r, f.d + f.dir * 6);
    const ux = ahead[0] - me[0];
    const uy = ahead[1] - me[1];
    const l = Math.hypot(ux, uy) || 1;
    return fleet.some((o) => {
      if (o === f || o.dir !== f.dir || o.d < 0 || o.d > o.r.len) return false;
      if (o.r !== f.r) {
        /* The other Central line route is on the same track at the London end. Which of two is in front goes by how far each is from that
           end, so they can never both wait, also side by side where the routes join */
        const far = (o.d + f.r.len - o.r.len - f.d) * f.dir;
        return f.r.k === 'central' && o.r.k === 'central' && o.r.len - o.d < SHARED + LENGTH && far > 0 && far < LENGTH + 5;
      }
      const p = W.where(o.r, o.d);
      const dx = p[0] - me[0];
      const dy = p[1] - me[1];
      const q = Math.hypot(dx, dy);
      return q < LENGTH + 5 && (dx * ux + dy * uy) / l > 0.5 * q && q > 0.1;
    });
  }

  /* The lines whose trains turn round in sight (`crossover`, ends.js) */
  const turns = new Map(W.routes.map((r) => [r, crossover(r)]).filter(([, x]) => x));
  /* where one coming in to such an end waits while another is at it, short of the crossover; or null. One train at a time is in there */
  function hold(f) {
    const x = turns.get(f.r);
    if (!x || f.dir > 0 || f.turn) return null;
    const at = x.to + LENGTH / 2 + 1;
    if (f.d < at) return null;
    for (const o of fleet) if (o !== f && o.r === f.r && (o.turn || o.d < at - 0.01)) return at;
    return null;
  }
  /* whether `f` is on its way out over its crossover (`turn`): then each carriage goes by where it is itself, and follows the curve */
  function cross(f) {
    const x = turns.get(f.r);
    if (!x) return;
    /* from its middle to the far end of an end carriage */
    const reach = 1.5 * CAR.S * terminalScale(x, f.d, big);
    if (f.turn) {
      if (f.d - reach >= x.to) [f.turn, f.lane] = [false, 1];
      else if (f.dir < 0 && f.d + reach <= x.from) f.turn = false;
    } else if (f.dir > 0 && f.lane < 0 && f.d <= x.from) f.turn = true;
  }

  /* `slim`: how wide the line is that they run on, and `big` how large they are themselves (stature.js). They go that much
     slower over the ground */
  let slim = 1;
  let big = 1;
  /* on the homepage one of them is led (story/) */
  const lead = leader(fleet, stabled);
  /* `halted`: only the one that is led moves */
  function drive(dt, halted = false) {
    lead.drive(dt, halted);
    if (halted) return;
    for (const f of fleet) {
      if (lead.has(f)) continue;
      const { r } = f;
      const half = LENGTH / 2;
      if (only && !f.span) continue;
      cross(f);
      /* one that turns where there is no crossover, as a real one may, goes from sight and comes again on the other track */
      if (!f.turn && f.lane !== f.dir) {
        f.fade = Math.max(0, (f.fade ?? 1) - dt * FADE);
        if (!f.fade) f.lane = f.dir;
      } else if (f.fade < 1) f.fade = Math.min(1, f.fade + dt * FADE);
      /* one that is a real train goes where that is, and stops when it does */
      if (typeof f.live === 'number') {
        f.v = f.dwell = 0;
        const x = turns.get(r);
        /* no further in than where one stands at the end of its line */
        follow(f, 2 * S.trainSpeed * dt * Math.max(slim, 0.12), Math.max(x?.stand ?? 0, hold(f) ?? 0));
        continue;
      }
      advance(f, dt);
    }
  }

  /* `dt` seconds of a made-up train. `ahead`: it is only being asked where it would be, so no other train holds it up */
  function advance(f, dt, ahead = false) {
    const { r } = f;
    const half = LENGTH / 2;
    if (f.dwell > 0) {
      f.dwell -= dt;
      f.v = 0;
      return;
    }
    /* a line that begins on the land has its last stop there, and a train does not go past that */
    const stays = !r.startOpen && !(f.span?.[0] > 0);
    const x = stays ? turns.get(r) : null;
    const lo = stays ? (x ? x.stand : half + 0.4) : f.span ? f.span[0] - OFF : -half - 2;
    const hi = f.span ? f.span[1] + OFF : r.len + half + 2;
    let next = 99;
    /* past where the followed one stands it goes without a stop (story/) */
    if (!f.through) for (const s of r.stops) {
      const far = (s - f.d) * f.dir;
      if (far > 0.05 && far < next) next = far;
    }
    /* it slows for the end of its line, and for where it waits to be let in there */
    const wait = ahead ? null : hold(f);
    if (x && f.dir < 0) next = Math.min(next, Math.max(0, f.d - (wait ?? lo)));
    const stop = !ahead && close(f);
    const want = stop ? 0 : Math.min(S.trainSpeed, 1.1 + next * 1.5);
    f.v += clamp(want - f.v, -26 * dt, S.trainPull * dt);
    if (stop && f.v < 0.4) f.v = 0;
    const was = f.d;
    f.d += f.dir * f.v * dt * Math.max(slim, 0.12);
    const at = r.stops.find((s) => (s - was) * f.dir > 0.0001 && (s - f.d) * f.dir <= 0.02);
    if (wait !== null && f.d < wait) {
      f.d = wait;
      f.v = 0;
    } else if (at !== undefined && at > lo && at < hi) {
      f.d = at;
      f.dwell = S.trainStop;
    } else if (f.d >= hi) {
      Object.assign(f, { d: hi, dir: -1, lane: -1, dwell: f.span ? AWAY : 2.6 });
    } else if (f.d <= lo && (!stays || f.dir < 0)) {
      /* one that the story has left right at the end of its line goes on from there */
      Object.assign(f, { d: lo, dir: 1, dwell: stays ? 2.2 : f.span ? AWAY : 2.6 });
      /* at the end of its line it stays on the track it came in on, until the crossover */
      if (!stays) f.lane = 1;
      else if (x) f.turn = true;
    }
  }

  /* The level crossing on each line that has it, as a distance along it */
  const gates = new Map();
  for (const c of CROSSINGS.filter((c) => c.how === 'level'))
    for (const r of W.routes) {
      let closest = null;
      for (let i = 1; i < r.p.length; i++) {
        const [a, b] = [r.p[i - 1], r.p[i]];
        const [u, v] = [b[0] - a[0], b[1] - a[1]];
        const k = clamp(((c.x - a[0]) * u + (c.y - a[1]) * v) / (u * u + v * v || 1), 0, 1);
        const gap = Math.hypot(c.x - a[0] - u * k, c.y - a[1] - v * k);
        // At a crossing near a polyline vertex, several segments can be
        // within tolerance. Use the true nearest projection, not the final
        // segment in source order (which changes when a route is surveyed).
        if (gap < 0.2 && (!closest || gap < closest.gap)) closest = { gap, at: r.cum[i - 1] + Math.hypot(u, v) * k, road: halfRoad(c.kind, 20) * c.slant + 0.05 };
      }
      if (closest) gates.set(r, closest);
    }
  /* Is a train on the level crossing, or will one be within `soon` seconds? A made-up one is asked where it is going to be,
     stops and all. A real one, and the one that is led, only goes to where it is told it is (the feed gives a place, no speed) and
     stands there, so it counts only while it is on its way onto the road and will be there in time, at the speed it goes (`follow`) */
  function due(soon) {
    /* from a train's middle to the end of its end carriage */
    const length = (((CARS - 1) / 2) * CAR.S + (CAR.L * CAR.K) / 2) * big;
    return fleet.some((f) => {
      const gate = gates.get(f.r);
      if (!gate) return false;
      const reach = length + gate.road;
      const off = gate.at - f.d;
      if (Math.abs(off) <= reach) return true;
      if (!soon) return false;
      if (typeof f.live === 'number' || lead.has(f)) {
        const go = (lead.has(f) ? lead.to() : f.live) - f.d;
        const short = off * Math.sign(go) - reach;
        return short > 0 && short <= Math.min(Math.abs(go), 2 * S.trainSpeed * Math.max(slim, 0.12) * soon);
      }
      if (only && !f.span) return false;
      const then = { ...f };
      for (let t = 0; t < soon; t += 0.1) {
        advance(then, 0.1, true);
        if (Math.abs(gate.at - then.d) <= reach) return true;
      }
      return false;
    });
  }

  function onTrack(r, d, lane) {
    const a = W.where(r, d - 0.35);
    const b = W.where(r, d + 0.35);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const p = W.where(r, d);
    return [p[0] + ((b[1] - a[1]) / l) * lane * CAR.lane * slim, p[1] - ((b[0] - a[0]) / l) * lane * CAR.lane * slim];
  }

  /* The trains of one town that stands alone keep to its own stretch of line: `t`, or null for the whole railway. Those
     elsewhere come round to its ends, which is only done once they are out of sight. */
  function keepTo(t) {
    if (t === only) return;
    only = t;
    const share = new Map();
    for (const f of fleet) {
      f.span = t && span(f.r, t);
      if (!f.span) continue;
      const [a, b] = f.span;
      if (f.d > a - OFF && f.d < b + OFF) continue;
      const n = share.get(f.r) || 0;
      share.set(f.r, n + 1);
      const dir = f.d < a ? 1 : -1;
      Object.assign(f, { turn: false, d: dir > 0 ? a - OFF : b + OFF, dir, lane: dir, v: 0, dwell: 0.3 + n * 2.2 });
    }
  }

  /* grown(k) is how much of carriage k is there, 0 to 1: they shrink away over the app's map. stands(town) is how
     much of a town is, or with null of the country between them */
  function place(grown, stands, wide = 1, large = wide, yarded = true) {
    let any = false;
    [slim, big] = [wide, large];
    for (const f of everywhere) {
      const scale = f.cars[0].stabled ? big : terminalScale(turns.get(f.r), f.d, big);
      for (let k = 0; k < CARS; k++) {
        const c = f.cars[k];
        const d = f.d + ((CARS - 1) / 2 - k) * CAR.S * scale;
        let z = grown(k) * stands(over(f.r, d));
        /* one left in a yard is there only while its tracks are (`yarded`), and not over another town's land while a town stands alone */
        if (c.stabled && (!yarded || (only && over(f.r, d) !== only))) z = 0;
        /* past the edge of the land it has faded away */
        const there = thereOf(W, f.r, d, CAR.L * CAR.K * scale) * (f.here ?? 1) * (f.fade ?? 1);
        kinds[c.kind].there.setX(c.slot, there);
        if (!there) z = 0;
        /* all of it in the tunnel, or its middle: then it cannot be met */
        const length = CAR.L * CAR.K * scale;
        c.inside = d < f.r.under;
        c.visible = z > 0 && d <= f.r.len + 0.4 && !(f.r.startOpen && d < -0.4) && d > f.r.under - length / 2 && !(f.span?.[1] <= f.r.under);
        any ||= c.visible;
        const mouth = kinds[c.kind].mouth;
        if (f.r.under && d < f.r.under + length) {
          const [p, o] = [W.where(f.r, f.r.under), W.where(f.r, f.r.under + 0.6)];
          const l = Math.hypot(p[0] - o[0], p[1] - o[1]) || 1;
          const [u, v] = [(p[0] - o[0]) / l, (p[1] - o[1]) / l];
          mouth.setXYZ(c.slot, u, v, p[0] * u + p[1] * v);
        } else mouth.setXYZ(c.slot, 0, 0, 0);
        const q = CAR.L * CAR.K * 0.34 * scale;
        const x = f.turn && turns.get(f.r);
        const a = onTrack(f.r, d + q, x ? laneAt(x, d + q) : f.lane);
        const b = onTrack(f.r, d - q, x ? laneAt(x, d - q) : f.lane);
        /* one that keeps to a town rides at its height, also where its line runs out over the edge */
        const y = c.visible && f.span ? heightOf(only) : c.visible ? (liftAt(W.where(f.r, d + q)) + liftAt(W.where(f.r, d - q))) / 2 : 0;
        c.x = (a[0] + b[0]) / 2;
        c.z = (a[1] + b[1]) / 2;
        c.y = y;
        /* what of it can be tapped (`shownAs`, buses.js): half the gap to the next is its own */
        const along = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
        c.dx = (a[0] - b[0]) / along;
        c.dz = (a[1] - b[1]) / along;
        c.long = (CAR.S * scale * z) / 2;
        c.wide = (CAR.W * CAR.K * scale * z) / 2;
        c.high = CAR.H * CAR.K * scale * z;
        /* up on its arches, and leaning on the way there */
        const [high, low] = [lifted(f.r, d + q, slim, W.flat), lifted(f.r, d - q, slim, W.flat)];
        const back = k === CARS - 1;
        c.y += (high + low) / 2;
        c.y0 = c.y + BED;
        spot.set(c.x, c.y + BED + 0.02 * slim, c.z);
        spin.setFromEuler(tilt.set((back ? 1 : -1) * Math.atan2(high - low, 2 * q), Math.atan2(a[0] - b[0], a[1] - b[1]) + (back ? Math.PI : 0), 0));
        at.compose(spot, spin, size.setScalar(c.visible ? CAR.K * z * scale : 0));
        const { parts, shade } = kinds[c.kind];
        for (const m of parts) m.setMatrixAt(c.slot, at);
        at.setPosition(0, 0, 0);
        lay.multiplyMatrices(FLAT, at).setPosition(c.x, spot.y - 0.02 * slim, c.z);
        shade.setMatrixAt(c.slot, lay);
      }
    }
    for (const { parts, shade, there, mouth } of each) {
      there.needsUpdate = mouth.needsUpdate = true;
      for (const m of parts) {
        m.visible = any;
        m.instanceMatrix.needsUpdate = true;
      }
      shade.visible = any;
      shade.instanceMatrix.needsUpdate = true;
    }
  }

  const near = (p, far) => fleet.some((f) => f.cars.some((c) => c.visible && Math.hypot(c.x - p[0], c.z - p[1]) < far));
  /* A carriage shines a little with its own painting (carriages.js), so that it is white and red and not a grey one in its own shade: by
     day, and more so at night, when its windows are lit. The light of the night is blue, and this makes up for that */
  const light = () => {
    const n = night.value;
    for (const { parts } of each)
      for (const m of parts)
        for (const q of [].concat(m.material)) q.emissiveMap ? q.emissive.setRGB(lerp(DAY, 1.2, n), lerp(DAY, 1.05, n), lerp(DAY, 0.74, n)) : q.emissive.setScalar(0.03 + n * 0.09);
  };
  const textures = each.flatMap(({ parts }) => parts.flatMap((m) => [].concat(m.material).flatMap((q) => [q.map, q.emissiveMap].filter(Boolean))));
  return {
    /* the carriages there are to see */
    get running() {
      return fleet.flatMap((f) => f.cars.filter((c) => c.visible && !c.inside));
    },
    /* those of the trains in the yards, for a test to read */
    get standing() {
      return stabled.flatMap((f) => f.cars.filter((c) => c.visible));
    },
    /* where the real ones are (live.js) */
    steer(targets) {
      pair(fleet, targets);
    },
    drive, due, place, lead, keepTo, near, light, textures, meshes: each.flatMap(({ parts, shade }) => [...parts, shade]),
  };
}
