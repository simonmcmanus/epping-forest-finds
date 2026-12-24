/* Running the trains: they stop at stations, keep their distance and turn round in the cloud. */
import { carModel } from './carriages.js';
import { CAR, BED } from './constants.js';
import { S } from './settings.js';
import { clamp } from './util.js';

const CARS = 3;
const LENGTH = CARS * CAR.S;

export function trains({ W, scene, aniso, night, liftAt }) {
  const proto = {};
  for (const central of [true, false]) for (const cab of [true, false]) proto[`${central}-${cab}`] = carModel(central, cab, aniso);
  const fleet = [];
  for (const r of W.routes) {
    for (let i = 0; i < r.trains; i++) {
      const cars = Array.from({ length: CARS }, (_, k) => {
        const m = proto[`${r.k === 'central'}-${k === 0 || k === CARS - 1}`].clone();
        scene.add(m);
        return m;
      });
      const d = r.n === 'main' ? [r.len * 0.24, r.len * 0.66][i] : r.len * (r.n === 'wanstead' ? 0.12 : 0.35);
      const dir = r.n === 'main' && i ? -1 : 1;
      fleet.push({ r, cars, d, dir, lane: dir, dwell: 0, v: 0 });
    }
  }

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
      const next = r.stops.map((s) => (s - f.d) * f.dir).filter((s) => s > 0.05);
      const stop = close(f);
      const want = stop ? 0 : Math.min(S.trainSpeed, 1.1 + Math.min(99, ...next) * 1.5);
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
    for (const f of fleet) {
      f.cars.forEach((m, k) => {
        const d = f.d + ((CARS - 1) / 2 - k) * CAR.S;
        const z = grown(k);
        m.visible = z > 0 && d <= f.r.len + 0.4 && !(f.r.startOpen && d < -0.4);
        if (!m.visible) return;
        m.scale.setScalar(CAR.K * z);
        const q = CAR.L * CAR.K * 0.34;
        const a = onTrack(f.r, d + q, f.lane);
        const b = onTrack(f.r, d - q, f.lane);
        const y = (liftAt(W.where(f.r, d + q)) + liftAt(W.where(f.r, d - q))) / 2;
        m.position.set((a[0] + b[0]) / 2, y + BED + 0.02, (a[1] + b[1]) / 2);
        m.rotation.set(0, Math.atan2(a[0] - b[0], a[1] - b[1]) + (k === CARS - 1 ? Math.PI : 0), 0);
      });
    }
  }

  const near = (p, far) => fleet.some((f) => f.cars.some((m) => m.visible && Math.hypot(m.position.x - p[0], m.position.z - p[1]) < far));
  /* lit windows at night */
  const light = () => {
    for (const m of Object.values(proto))
      m.traverse((o) => [].concat(o.material || []).forEach((q) => q.emissive?.setScalar(0.012 + night.value * 0.07)));
  };
  return { drive, place, near, light };
}
