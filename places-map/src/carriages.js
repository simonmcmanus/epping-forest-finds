/* The trains: painted Central line and Overground carriages. */
import * as T from 'three';
import { toCreasedNormals, mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CAR, RED, ORANGE } from './constants.js';
import { clamp, cnv, texture } from './util.js';
/* where its doors are along one side, and its windows between them: left edge and width */
const DOORS = { true: [90, 300, 500], false: [90, 342, 594] };
const GAPS = {
  true: [
    [14, 60],
    [190, 96],
    [400, 84],
  ],
  false: [
    [14, 60],
    [192, 132],
    [444, 132],
    [696, 58],
  ],
};
/* What shines at night: the windows, and the carriage's own painting under them, less strong, so that it keeps its colours in
   the dark (`light` in trains.js says how much) */
const FAINT = 0.62;
const LAMP = '#f6d694';
function glow(paint, shine) {
  const c = cnv(paint.width, paint.height);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  g.globalAlpha = FAINT;
  g.drawImage(paint, 0, 0);
  g.globalAlpha = 1;
  g.fillStyle = LAMP;
  g.beginPath();
  shine(g);
  g.fill();
  return c;
}
const sideGlow = (paint, cab) =>
  glow(paint, (g) => {
    for (const x of DOORS[cab]) for (const d of [8, 48]) g.roundRect(x + d, 116, 28, 74, 7);
    for (const [x, w] of GAPS[cab]) g.roundRect(x, 116, w, 80, 9);
  });
const noseGlow = (paint) =>
  glow(paint, (g) => {
    for (const x of [38, 218]) {
      g.moveTo(x + 17, 182);
      g.arc(x, 182, 17, 0, 7);
    }
    g.roundRect(112, 14, 32, 14, 3);
  });
function carPaint(central, cab) {
  /* one side of a carriage, nose to the right */
  const c = cnv(768, 320),
    g = c.getContext('2d'),
    R = (x, y, w, h, f, r = 0) => {
      g.fillStyle = f;
      g.beginPath();
      g.roundRect(x, y, w, h, r);
      g.fill();
    },
    main = central ? RED : ORANGE;
  R(0, 0, 768, 320, central ? '#eef0f3' : '#f4f4f1');
  const q = g.createLinearGradient(0, 0, 0, 90);
  q.addColorStop(0, central ? '#eef1f4' : '#b9bec5');
  q.addColorStop(1, central ? '#fbfcfd' : '#d2d6da');
  g.fillStyle = q;
  g.fillRect(0, 0, 768, 78);
  R(0, 250, 768, 70, central ? '#1a3f9e' : '#262a31');
  R(0, 244, 768, 8, central ? '#0d2a72' : ORANGE);
  if (!central) R(0, 78, 768, 14, ORANGE);
  for (const x of DOORS[cab]) {
    R(x - 4, 92, 92, 196, '#3b1210', 6);
    R(x, 96, 84, 190, main, 5);
    R(x + 40, 96, 4, 190, 'rgba(60,0,0,.65)');
    R(x + 8, 116, 28, 74, '#14202d', 7);
    R(x + 48, 116, 28, 74, '#14202d', 7);
    R(x + 11, 119, 8, 66, 'rgba(190,220,240,.35)', 4);
    R(x + 51, 119, 8, 66, 'rgba(190,220,240,.35)', 4);
  }
  for (const [x, w] of GAPS[cab]) {
    R(x - 4, 112, w + 8, 88, '#aab2bd', 12);
    R(x, 116, w, 80, '#182635', 9);
    const s = g.createLinearGradient(x, 116, x + w, 196);
    s.addColorStop(0, 'rgba(200,228,245,.55)');
    s.addColorStop(0.45, 'rgba(200,228,245,.05)');
    s.addColorStop(1, 'rgba(255,225,150,.22)');
    g.fillStyle = s;
    g.fillRect(x + 4, 120, w - 8, 72);
  }
  if (cab) {
    g.fillStyle = main;
    g.beginPath();
    g.moveTo(640, 0);
    g.lineTo(768, 0);
    g.lineTo(768, 320);
    g.lineTo(610, 320);
    g.quadraticCurveTo(660, 160, 640, 0);
    g.fill();
    R(664, 104, 60, 90, '#14202d', 12);
  }
  return c;
}
function nosePaint(central) {
  const c = cnv(256, 256),
    g = c.getContext('2d'),
    R = (x, y, w, h, f, r = 0) => {
      g.fillStyle = f;
      g.beginPath();
      g.roundRect(x, y, w, h, r);
      g.fill();
    };
  R(0, 0, 256, 256, central ? RED : ORANGE);
  R(16, 54, 224, 92, '#101a25', 26);
  R(100, 46, 56, 176, central ? '#b51813' : '#c9650a', 8);
  R(108, 58, 40, 78, '#101a25', 8);
  const s = g.createLinearGradient(0, 54, 120, 146);
  s.addColorStop(0, 'rgba(200,230,245,.55)');
  s.addColorStop(0.6, 'rgba(200,230,245,0)');
  g.fillStyle = s;
  g.fillRect(24, 60, 70, 78);
  R(0, 214, 256, 42, central ? '#1a3f9e' : '#262a31');
  for (const x of [38, 218]) {
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(x, 182, 17, 0, 7);
    g.fill();
    g.fillStyle = '#fff3b8';
    g.beginPath();
    g.arc(x, 182, 12, 0, 7);
    g.fill();
  }
  R(112, 14, 32, 14, '#ffb52e', 3);
  return c;
}
export function carModel(central, cab, aniso) {
  const { L, W, H } = CAR,
    s = new T.Shape(),
    w = W / 2,
    B = 0.16;
  /* the round-shouldered profile of a tube carriage */
  s.moveTo(-w * 0.86, 0);
  s.lineTo(w * 0.86, 0);
  s.quadraticCurveTo(w, 0, w, 0.2);
  s.lineTo(w, H * 0.52);
  s.bezierCurveTo(w, H * 0.86, w * 0.62, H, 0, H);
  s.bezierCurveTo(-w * 0.62, H, -w, H * 0.86, -w, H * 0.52);
  s.lineTo(-w, 0.2);
  s.quadraticCurveTo(-w, 0, -w * 0.86, 0);
  let g = new T.ExtrudeGeometry(s, {
    depth: L - B * 2,
    bevelEnabled: true,
    bevelThickness: B,
    bevelSize: B * 0.8,
    bevelOffset: -B * 0.8,
    bevelSegments: 3,
    curveSegments: 9,
  });
  g.translate(0, 0, B - L / 2);
  const gr = g.groups.slice();
  g = toCreasedNormals(g, 0.8);
  const p = g.attributes.position,
    uv = g.attributes.uv,
    mats = [];
  g.groups = [];
  const cap = gr.find((x) => x.materialIndex === 0),
    side = gr.find((x) => x.materialIndex === 1);
  const half = cap.count / 2;
  /* length runs along z; the front is +z */
  for (let i = side.start; i < side.start + side.count; i++)
    uv.setXY(i, p.getZ(i) / L + 0.5, clamp(p.getY(i) / H, 0.01, 0.99) * 0.98 + 0.01);
  for (let i = cap.start; i < cap.start + cap.count; i++) uv.setXY(i, p.getX(i) / W + 0.5, p.getY(i) / H);
  let zf = 0;
  for (let i = cap.start; i < cap.start + half; i++) zf += p.getZ(i);
  const frontFirst = zf > 0;
  g.addGroup(side.start, side.count, 0);
  g.addGroup(cap.start, half, frontFirst ? 1 : 2);
  g.addGroup(cap.start + half, half, frontFirst ? 2 : 1);
  const ph = (o) => new T.MeshPhongMaterial({ shininess: 60, specular: 0x50555c, emissive: 0x1c1e20, ...o });
  const [flank, nose] = [carPaint(central, cab), cab && nosePaint(central)];
  mats.push(
    ph({ map: texture(flank, aniso), emissiveMap: texture(sideGlow(flank, cab), aniso) }),
    cab ? ph({ map: texture(nose, aniso), emissiveMap: texture(noseGlow(nose), aniso) }) : ph({ color: '#2b2f36' }),
    ph({ color: '#2b2f36' }),
  );
  const m = new T.Group(),
    body = new T.Mesh(g, mats);
  g.translate(0, 0.34, 0);
  m.add(body);
  const bits = [],
    add = (w, h, l, x, y, z, c) => {
      const b = new T.BoxGeometry(w, h, l);
      b.translate(x, y, z);
      const k = new T.Color(c),
        a = new Float32Array(72);
      for (let i = 0; i < 24; i++) a.set([k.r, k.g, k.b], i * 3);
      b.setAttribute('color', new T.BufferAttribute(a, 3));
      bits.push(b);
    };
  /* roof boxes with grilles, wheels in shadow below */
  for (const z of cab ? [-1.35, 0.35] : [-1.35, 0, 1.35]) {
    add(W * 0.44, 0.16, 0.95, 0, 0.34 + H + 0.02, z, central ? '#d3d8de' : '#7d838c');
    for (let i = -1; i < 2; i++) add(W * 0.34, 0.04, 0.12, 0, 0.34 + H + 0.11, z + i * 0.27, central ? '#a4abb5' : '#4b5058');
  }
  for (const z of [-L * 0.32, L * 0.32]) add(W * 0.74, 0.42, 0.95, 0, 0.22, z, '#17191d');
  m.add(new T.Mesh(mergeGeometries(bits), ph({ vertexColors: true })));
  return m;
}
