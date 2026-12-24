/* Everything that stands still: the light, the country beyond, and each town with its trees, houses, buildings and cows. */
import * as T from 'three';
import { DEPTH, GW, GH } from './constants.js';
import { cutouts } from './cutouts.js';
import { herdLife } from './cows.js';
import { land } from './land.js';
import { cloudPaint } from './clouds.js';
import { S } from './settings.js';
import { cnv, lerp, noise, rnd, soft, texture, trace } from './util.js';

/* the colour the country fades to: by day, and at night */
const HAZE = [new T.Color('#dfe9e2'), new T.Color('#12181a')];
const COW = 2.35;

export function lights(scene, phone) {
  const sky = new T.HemisphereLight('#f3f8ff', '#a9b27c', 2);
  const sun = new T.DirectionalLight('#fff0d2', 2.1);
  sun.position.set(-70, 120, 55);
  sun.target.position.set(4, 0, 14);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -85, right: 85, top: 95, bottom: -95, near: 10, far: 330 });
  sun.shadow.mapSize.setScalar(phone ? 2048 : 4096);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.06;
  sun.shadow.radius = 4;
  scene.add(sky, sun, sun.target);
  const day = { sky: new T.Color('#f3f8ff'), earth: new T.Color('#a9b27c'), sun: new T.Color('#fff0d2') };
  const dusk = { sky: new T.Color('#6f86b8'), earth: new T.Color('#1d2a24'), sun: new T.Color('#9db6ee') };
  return (night) => {
    sky.color.lerpColors(day.sky, dusk.sky, night);
    sky.groundColor.lerpColors(day.earth, dusk.earth, night);
    sky.intensity = lerp(2, 0.62, night);
    sun.color.lerpColors(day.sun, dusk.sun, night);
    sun.intensity = lerp(2.1, 0.62, night);
  };
}

/* the country beyond, faint, so the towns stand out from it */
export function country(scene, aniso) {
  const far = cnv(1024, 1024);
  const g = far.getContext('2d');
  g.fillStyle = '#d5e0cf';
  g.fillRect(0, 0, 1024, 1024);
  const corner = (a, b) => [(a + rnd(a + 3, b) * 0.6) * 42, (b + rnd(b, a + 5) * 0.6) * 42];
  for (let i = -3; i < 26; i++) {
    for (let j = -3; j < 26; j++) {
      g.beginPath();
      trace(g, [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)]);
      g.fillStyle = ['#cfdcc6', '#dbe4d1', '#d2dfcd', '#e0e6d4', '#c9d8c4'][Math.floor(rnd(i, j + 40) * 5)];
      g.fill();
    }
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(soft(far, 32), 0, 0, 1024, 1024);
  g.globalCompositeOperation = 'soft-light';
  g.globalAlpha = 0.55;
  g.drawImage(noise(256, 40, 3, 40, 215), 0, 0, 1024, 1024);
  g.globalAlpha = 1;
  /* its rim melts away, so the haze behind it can be any colour */
  g.globalCompositeOperation = 'destination-out';
  const v = g.createRadialGradient(512, 512, 150, 512, 512, 512);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(0.55, 'rgba(0,0,0,.45)');
  v.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = v;
  g.fillRect(0, 0, 1024, 1024);

  /* see-through at the rim, yet drawn with the solid things: the app's map has to go over it and under the trees */
  const fields = new T.MeshLambertMaterial({
    map: texture(far, aniso),
    blending: T.CustomBlending,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
  });
  const base = new T.Mesh(new T.PlaneGeometry(420, 420), fields);
  base.rotation.x = -Math.PI / 2;
  base.position.set(5, -DEPTH - 0.02, 12);
  base.receiveShadow = true;
  const plain = new T.Mesh(new T.PlaneGeometry(4000, 4000), new T.MeshBasicMaterial({ color: HAZE[0], fog: false }));
  plain.rotation.x = -Math.PI / 2;
  plain.position.y = -DEPTH - 0.5;
  /* both are drawn before anything that is see-through */
  plain.renderOrder = -2;
  base.renderOrder = -1;
  scene.add(plain, base);
  const sky = new T.Color(HAZE[0]);
  scene.fog = new T.Fog(HAZE[0], 1, 2);
  return {
    light(night) {
      sky.lerpColors(HAZE[0], HAZE[1], night);
      plain.material.color.copy(sky);
      scene.fog.color.copy(sky);
    },
    /* with it hidden the canvas is clear glass over the app's map */
    show(on) {
      plain.visible = base.visible = on;
      scene.background = on ? sky : null;
    },
  };
}

function housePieces() {
  const walls = new T.BoxGeometry(1.25, 0.72, 0.95).toNonIndexed();
  walls.translate(0, 0.36, 0);
  const roof = new T.CylinderGeometry(0.001, 0.79, 0.62, 4, 1).toNonIndexed();
  roof.rotateY(Math.PI / 4);
  roof.scale(1.24, 1, 0.98);
  roof.translate(0, 1.03, 0);
  for (const g of [walls, roof]) g.computeVertexNormals();
  return [
    { geometry: walls, colours: ['#ecdcc0', '#f3ead6', '#d9a982', '#c98e6c', '#e8d5b0'] },
    { geometry: roof, colours: ['#a5553a', '#8d4a35', '#b9664a', '#5e6068', '#77503c'] },
  ];
}

export function towns({ scene, W, tex, trees, houses, ground, cliff, grain, aniso, night }) {
  const top = texture(ground, aniso);
  const pieces = housePieces();
  const blob = new T.CircleGeometry(1, 18).rotateX(-Math.PI / 2);
  const shade = new T.MeshBasicMaterial({ color: '#12261a', transparent: true, opacity: 0.3, depthWrite: false });
  const turn = new T.Quaternion();
  const matrix = new T.Matrix4();
  const colour = new T.Color();
  const UP = new T.Vector3(0, 1, 0);

  return W.towns.map((t) => {
    const group = new T.Group();
    const turf = new T.MeshLambertMaterial({ map: top });
    turf.onBeforeCompile = (s) => {
      s.uniforms.grain = { value: grain };
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D grain;').replace(
        '#include <map_fragment>',
        `#include <map_fragment>
          vec2 gq=vMapUv*vec2(${GW.toFixed(1)},${GH.toFixed(1)});float gn=texture2D(grain,gq/3.1).r*.6+texture2D(grain,gq/1.13).r*.4;diffuseColor.rgb*=.62+gn*.78;`,
      );
    };
    t.mesh = new T.Mesh(land(t), [turf, new T.MeshLambertMaterial({ map: cliff })]);
    t.mesh.castShadow = t.mesh.receiveShadow = true;
    t.mesh.userData.town = t;
    group.add(t.mesh);

    t.wood = trees.filter((q) => q.t === t);
    t.trees = cutouts(tex.trees, t.wood, { sway: S.sway, night });
    t.trees.renderOrder = 2;
    group.add(t.trees);
    t.uniforms = [t.trees.material.uniforms];

    const homes = houses.filter((q) => q.t === t);
    t.solid = homes.length
      ? pieces.map(({ geometry, colours }) => {
          const I = new T.InstancedMesh(geometry, new T.MeshLambertMaterial({ flatShading: true }), homes.length);
          homes.forEach((q, i) => {
            const s = 0.72 + q.k * 0.26;
            matrix.compose(new T.Vector3(q.x, 0, q.y), turn.setFromAxisAngle(UP, q.an), new T.Vector3(s, s, s));
            I.setMatrixAt(i, matrix);
            I.setColorAt(i, colour.set(colours[Math.floor(q.k * 997) % 5]));
          });
          I.castShadow = I.receiveShadow = true;
          group.add(I);
          return I;
        })
      : [];

    for (const m of W.marks.filter((m) => m.t === t.slug)) {
      const { image } = tex[m.id];
      m.W = (m.H * image.width) / image.height;
      m.mesh = cutouts(tex[m.id], [{ x: m.q[0], y: m.q[1], h: m.H, w: m.W, z0: -m.H * 0.012, tone: 1.02 }], { night });
      m.mesh.renderOrder = 4;
      m.stand = m.q;
      m.pop = 1;
      m.speed = 0;
      m.near = 1;
      group.add(m.mesh);
      t.uniforms.push(m.mesh.material.uniforms);
    }

    for (const h of W.herds.filter((h) => h.town === t)) {
      h.H = COW;
      h.life = herdLife(h, rnd, 24);
      h.mesh = cutouts(
        tex.cows,
        h.life.cows.map((c) => ({
          x: c.x,
          y: c.y,
          h: COW * c.k,
          w: (COW * c.k * 4) / 3,
          z0: -0.03,
          tone: c.tone,
          cell: [0, 0, 0.25, 1 / 3],
        })),
        { night },
      );
      h.shade = new T.InstancedMesh(blob, shade, h.life.cows.length || 1);
      h.shade.frustumCulled = false;
      h.mesh.renderOrder = 4;
      group.add(h.shade, h.mesh);
      t.uniforms.push(h.mesh.material.uniforms);
    }
    scene.add(group);
    return group;
  });
}

/* cloud banks where the lines leave the map */
export function banks({ scene, W, groups, aniso, night }) {
  const puff = texture(cloudPaint(), aniso);
  const ends = [];
  const puffs = [];
  for (const r of W.routes) {
    if (r.n === 'roding') continue;
    const at = [];
    if (r.n !== 'wanstead') at.push([r.len - 1, 1]);
    if (r.startOpen) at.push([0, 0.62]);
    for (const [d, z] of at) {
      const p = W.where(r, d);
      const small = z < 1;
      ends.push({ p, small });
      const items = [];
      for (let i = 0; i < 11; i++) {
        const a = i * 2.4;
        const rr = (0.4 + i * 0.5) * z;
        items.push({
          x: p[0] + Math.cos(a) * rr,
          y: p[1] + Math.sin(a) * rr * 0.8 + 0.6,
          h: (5.6 + rnd(i, 2) * 2.4) * z,
          w: (9 + rnd(i, 3) * 3.4) * z,
          z0: small ? 0.25 : -2.6 * z,
          flip: i % 2,
        });
      }
      items.sort((a, b) => a.y - b.y);
      const c = cutouts(puff, items, { cloud: true, solid: small, sway: 0.35, night });
      c.renderOrder = 5;
      puffs.push(c);
      const own = W.townOf(p);
      (own ? groups[own.i] : scene).add(c);
    }
  }
  return { ends, puffs };
}
