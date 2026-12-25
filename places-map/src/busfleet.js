/* The real buses and the lines of their routes along the streets, drawn: nothing of either unless there are live buses to
   show. Each town has its own stretches of line, which rise and sink with its land. */
import * as T from 'three';
import { ROUTES, busTargets, drive, steer, where } from './buses.js';
import { BED, RED, SLOPE } from './constants.js';
import { clamp, cnv, lerp, texture } from './util.js';

/* length, width and height of a bus, in map units, before `big` (stature.js) */
const L = 1.9,
  WIDE = 0.72,
  H = 0.9;
/* more than the ten routes ever have out at once */
const MOST = 400;
const DAY = 0.42;
const FLAT = new T.Matrix4().set(1, SLOPE[0], 0, 0, 0, 0, 0, 0, 0, SLOPE[1], 1, 0, 0, 0, 0, 1);

/* a side, an end or the roof: red, with its windows */
function paint(kind, lit) {
  const c = cnv(256, 128);
  const g = c.getContext('2d');
  const fill = (x, y, w, h, f, r = 0) => {
    g.fillStyle = f;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fill();
  };
  fill(0, 0, 256, 128, lit ? '#000' : RED);
  const glass = lit ? '#f6d694' : '#182635';
  if (kind === 'side') {
    for (let x = 12; x < 240; x += 48) {
      fill(x, 16, 38, 32, glass, 6);
      fill(x, 68, 38, 32, glass, 6);
    }
  } else if (kind === 'end') {
    fill(24, 14, 208, 36, glass, 10);
    fill(24, 66, 208, 36, glass, 10);
  } else if (!lit) fill(20, 20, 216, 88, '#b51813', 18);
  return c;
}

export function busfleet({ scene, W, groups, aniso, night, heightOf }) {
  const faces = Object.fromEntries(
    ['side', 'end', 'roof'].map((kind) => [kind, new T.MeshPhongMaterial({ shininess: 50, specular: 0x50555c, map: texture(paint(kind), aniso), emissiveMap: texture(paint(kind, true), aniso) })]),
  );
  /* right, left, top, bottom, front, back */
  const body = new T.BoxGeometry(WIDE, H, L).translate(0, H / 2, 0);
  const cars = new T.InstancedMesh(body, [faces.side, faces.side, faces.roof, faces.roof, faces.end, faces.end], MOST);
  const shade = new T.InstancedMesh(body, new T.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.24, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), MOST);
  shade.renderOrder = 2;
  for (const m of [cars, shade]) {
    m.frustumCulled = m.visible = false;
    m.count = 0;
    scene.add(m);
  }

  /* one ribbon a town, widened in the shader so that it keeps a few pixels from far off and a lane's width from near */
  const half = { value: 0.1 };
  const line = new T.MeshLambertMaterial({ color: new T.Color(RED).lerp(new T.Color('#fff'), 0.4), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  line.side = T.DoubleSide;
  line.onBeforeCompile = (s) => {
    s.uniforms.halfWidth = half;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float halfWidth;attribute vec2 side;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.xz+=side*halfWidth;');
  };
  const ribbons = W.towns.map((t) => {
    const position = [];
    const side = [];
    const normal = [];
    for (const { pieces } of ROUTES)
      for (const { town, points } of pieces) {
        if (town !== t.slug) continue;
        for (let i = 1; i < points.length; i++) {
          const [ax, ay] = points[i - 1];
          const [bx, by] = points[i];
          const l = Math.hypot(bx - ax, by - ay);
          if (!l) continue;
          const [nx, ny] = [(by - ay) / l, (ax - bx) / l];
          /* a little past each end, so that the corners close */
          const [ex, ey] = [(bx - ax) / l, (by - ay) / l];
          const corner = (x, y, k, on) => {
            position.push(x, 0.035, y);
            side.push(nx * k + ex * on * 0.6, ny * k + ey * on * 0.6);
            normal.push(0, 1, 0);
          };
          corner(ax, ay, 1, -1);
          corner(bx, by, 1, 1);
          corner(ax, ay, -1, -1);
          corner(bx, by, 1, 1);
          corner(bx, by, -1, 1);
          corner(ax, ay, -1, -1);
        }
      }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
    g.setAttribute('side', new T.Float32BufferAttribute(side, 2));
    const mesh = new T.Mesh(g, line);
    mesh.frustumCulled = mesh.visible = false;
    mesh.userData.laid = position.length > 0;
    groups[t.i].add(mesh);
    return mesh;
  });

  const fleet = new Map();
  const towns = new Map(W.towns.map((t) => [t.slug, t]));
  const shown = [];
  const at = new T.Matrix4();
  const lay = new T.Matrix4();
  const spin = new T.Quaternion();
  const spot = new T.Vector3();
  const size = new T.Vector3();
  const up = new T.Vector3(0, 1, 0);

  /* `grown`: how much of a bus is there, `stands(town)` how much of a town is, `big` how large it is, `wide` how wide a
     line is drawn (both stature.js), `ppu` how many pixels a map unit takes */
  function place(grown, stands, big, wide, ppu) {
    half.value = clamp(1.2 / ppu, 0.03, 0.16);
    ribbons.forEach((mesh, i) => (mesh.visible = fleet.size > 0 && mesh.userData.laid && grown > 0.99 && stands(W.towns[i]) > 0.99));
    let n = 0;
    shown.length = 0;
    for (const bus of fleet.values()) {
      const p = where(bus.route, bus.d);
      const town = p && towns.get(p[4]);
      const z = town ? grown * stands(town) : 0;
      if (!z || n === MOST) continue;
      const [x, y, dx, dy] = p;
      /* on the left of the road, as buses here drive */
      const out = 0.5 * WIDE * big * wide;
      spot.set(x + dy * out, heightOf(town) + BED * 0.5, y - dx * out);
      spin.setFromAxisAngle(up, Math.atan2(dx, dy));
      at.compose(spot, spin, size.setScalar(z * big));
      cars.setMatrixAt(n, at);
      at.setPosition(0, 0, 0);
      lay.multiplyMatrices(FLAT, at).setPosition(spot.x, spot.y - 0.02, spot.z);
      shade.setMatrixAt(n, lay);
      shown.push({ x: spot.x, y: spot.y, z: spot.z });
      n++;
    }
    for (const m of [cars, shade]) {
      m.count = n;
      m.visible = n > 0;
      m.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    steer: (list) => steer(fleet, busTargets(list)),
    drive: (dt) => drive(fleet, dt),
    place,
    /* the windows shine at night, as the trains' do (trains.js) */
    light() {
      const n = night.value;
      for (const m of Object.values(faces)) m.emissive.setRGB(lerp(DAY * 0.3, 1.1, n), lerp(DAY * 0.3, 1, n), lerp(DAY * 0.3, 0.72, n));
    },
    get running() {
      return shown;
    },
    textures: Object.values(faces).flatMap((m) => [m.map, m.emissiveMap]),
  };
}
