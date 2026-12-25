/* Running the trains: they stop at stations, keep their distance and turn round in the cloud. Carriages of one kind are
   drawn together. Their shadows are flattened copies of themselves: the shadows of the land stand still, so the real
   ones need not be drawn again for every frame a train moves. */
import * as T from 'three';
import { carModel } from './carriages.js';
import { CAR, BED } from './constants.js';
import { S } from './settings.js';
import { SLOPE } from './scenery.js';
import { clamp } from './util.js';

const CARS = 3;
const LENGTH = CARS * CAR.S;

/* laid flat on the track along the light (scenery.js) */
const FLAT = new T.Matrix4().set(1, SLOPE[0], 0, 0, 0, 0, 0, 0, 0, SLOPE[1], 1, 0, 0, 0, 0, 1);

export async function trains({ W, scene, aniso, night, liftAt, turn }) {
  const fleet = [];
  const cars = { 'true-true': 0, 'true-false': 0, 'false-true': 0, 'false-false': 0 };
  for (const r of W.routes) {
    for (let i = 0; i < r.trains; i++) {
      const d = r.n === 'main' ? [r.len * 0.24, r.len * 0.66][i] : r.len * (r.n === 'wanstead' ? 0.12 : 0.35);
      const dir = r.n === 'main' && i ? -1 : 1;
      const units = Array.from({ length: CARS }, (_, k) => {
        const kind = `${r.k === 'central'}-${k === 0 || k === CARS - 1}`;
        return { kind, slot: cars[kind]++, x: 0, z: 0, visible: false };
      });
      fleet.push({ r, cars: units, d, dir, lane: dir, dwell: 0, v: 0 });
    }
  }
  const kinds = {};
  const dark = new T.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.24, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  for (const kind of Object.keys(cars)) {
    const model = carModel(...kind.split('-').map((v) => v === 'true'), aniso);
    const parts = model.children.map((m) => new T.InstancedMesh(m.geometry, m.material, cars[kind]));
    const shade = new T.InstancedMesh(model.children[0].geometry, dark, cars[kind]);
    shade.renderOrder = 2;
    for (const m of [...parts, shade]) {
      m.frustumCulled = m.visible = false;
      scene.add(m);
    }
    kinds[kind] = { parts, shade };
    await turn();
  }
  const each = Object.values(kinds);
  const at = new T.Matrix4();
  const lay = new T.Matrix4();
  const spin = new T.Quaternion();
  const spot = new T.Vector3();
  const size = new T.Vector3();
  const UP = new T.Vector3(0, 1, 0);

  /* is another train close in front, on the same line and going the same way? */
  function close(f) {
    const me = W.where(f.r, f.d);
    const ahead = W.where(f.r, f.d + f.dir * 6);
    const ux = ahead[0] - me[0];
    const uy = ahead[1] - me[1];
    const l = Math.hypot(ux, uy) || 1;
    return fleet.some((o) => {
      if (o === f || o.r.k !== f.r.k || o.dir !== f.dir || o.d < 0 || o.d > o.r.len) return false;
      const p = W.where(o.r, o.d);
      const dx = p[0] - me[0];
      const dy = p[1] - me[1];
      const q = Math.hypot(dx, dy);
      return q < LENGTH + 5 && (dx * ux + dy * uy) / l > 0.5 * q && q > 0.1;
    });
  }

  function drive(dt) {
    for (const f of fleet) {
      const { r } = f;
      const half = LENGTH / 2;
      f.lane += clamp(f.dir - f.lane, -dt * 1.6, dt * 1.6);
      if (f.dwell > 0) {
        f.dwell -= dt;
        f.v = 0;
        continue;
      }
      const lo = r.startOpen ? -half - 2 : half + 0.4;
      const hi = r.len + half + 2;
      let next = 99;
      for (const s of r.stops) {
        const far = (s - f.d) * f.dir;
        if (far > 0.05 && far < next) next = far;
      }
      const stop = close(f);
      const want = stop ? 0 : Math.min(S.trainSpeed, 1.1 + next * 1.5);
      f.v += clamp(want - f.v, -26 * dt, S.trainPull * dt);
      if (stop && f.v < 0.4) f.v = 0;
      const was = f.d;
      f.d += f.dir * f.v * dt;
      const at = r.stops.find((s) => (s - was) * f.dir > 0.0001 && (s - f.d) * f.dir <= 0.02);
      if (at !== undefined && at > lo && at < hi) {
        f.d = at;
        f.dwell = S.trainStop;
      } else if (f.d >= hi) {
        Object.assign(f, { d: hi, dir: -1, lane: -1, dwell: 2.6 });
      } else if (f.d <= lo) {
        Object.assign(f, { d: lo, dir: 1, dwell: r.startOpen ? 2.6 : 2.2 });
        if (r.startOpen) f.lane = 1;
      }
    }
  }

  function onTrack(r, d, lane) {
    const a = W.where(r, d - 0.35);
    const b = W.where(r, d + 0.35);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const p = W.where(r, d);
    return [p[0] + ((b[1] - a[1]) / l) * lane * CAR.lane, p[1] - ((b[0] - a[0]) / l) * lane * CAR.lane];
  }

  /* grown(k) is how much of carriage k is there, 0 to 1: they appear one by one in the opening and shrink away on a town page */
  function place(grown) {
    let any = false;
    for (const f of fleet) {
      for (let k = 0; k < CARS; k++) {
        const c = f.cars[k];
        const d = f.d + ((CARS - 1) / 2 - k) * CAR.S;
        const z = grown(k);
        c.visible = z > 0 && d <= f.r.len + 0.4 && !(f.r.startOpen && d < -0.4);
        any ||= c.visible;
        const q = CAR.L * CAR.K * 0.34;
        const a = onTrack(f.r, d + q, f.lane);
        const b = onTrack(f.r, d - q, f.lane);
        const y = c.visible ? (liftAt(W.where(f.r, d + q)) + liftAt(W.where(f.r, d - q))) / 2 : 0;
        c.x = (a[0] + b[0]) / 2;
        c.z = (a[1] + b[1]) / 2;
        spot.set(c.x, y + BED + 0.02, c.z);
        spin.setFromAxisAngle(UP, Math.atan2(a[0] - b[0], a[1] - b[1]) + (k === CARS - 1 ? Math.PI : 0));
        at.compose(spot, spin, size.setScalar(c.visible ? CAR.K * z : 0));
        const { parts, shade } = kinds[c.kind];
        for (const m of parts) m.setMatrixAt(c.slot, at);
        at.setPosition(0, 0, 0);
        lay.multiplyMatrices(FLAT, at).setPosition(c.x, spot.y - 0.02, c.z);
        shade.setMatrixAt(c.slot, lay);
      }
    }
    for (const { parts, shade } of each) {
      for (const m of parts) {
        m.visible = any;
        m.instanceMatrix.needsUpdate = true;
      }
      shade.visible = any;
      shade.instanceMatrix.needsUpdate = true;
    }
  }

  const near = (p, far) => fleet.some((f) => f.cars.some((c) => c.visible && Math.hypot(c.x - p[0], c.z - p[1]) < far));
  /* lit windows at night */
  const light = () => {
    for (const { parts } of each) for (const m of parts) for (const q of [].concat(m.material)) q.emissive.setScalar(0.012 + night.value * 0.07);
  };
  const textures = each.flatMap(({ parts }) => parts.flatMap((m) => [].concat(m.material).flatMap((q) => q.map || [])));
  return { drive, place, near, light, textures, meshes: each.flatMap(({ parts, shade }) => [...parts, shade]) };
}
