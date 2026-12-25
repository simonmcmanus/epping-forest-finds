/* Everything that stands still: the light, the country beyond, and each town with its trees, houses, buildings and cows. */
import * as T from 'three';
import { DEPTH, GW, GH, LIT, PAD, SUN } from './constants.js';
import { cutouts } from './cutouts.js';
import { herdLife } from './cows.js';
import { land } from './land.js';
import { cloudPaint } from './clouds.js';
import { S } from './settings.js';
import { cnv, lerp, noise, rnd, soft, texture, trace } from './util.js';

/* the colour the country fades to: by day, and at night */
export const HAZE = [new T.Color('#dfe9e2'), new T.Color('#12181a')];
const FIELDS = [new T.Color('#c9d6bd'), new T.Color('#222e2c')];
const COW = 2.35;

const UP = new T.Vector3(0, 1, 0);

/* what the shadows cover, as the sun sees it: all of the land, and what stands on it */
const SHADE = { left: -106, right: 72, top: 88, bottom: -74 };
export function lights(scene, phone) {
  const sky = new T.HemisphereLight('#f3f8ff', '#a9b27c', 2);
  const sun = new T.DirectionalLight('#fff0d2', 2.1);
  sun.position.set(...SUN);
  sun.target.position.set(...LIT);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { ...SHADE, near: 10, far: 330 });
  sun.shadow.mapSize.setScalar(phone ? 2048 : 4096);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.06;
  sun.shadow.radius = 4;
  scene.add(sky, sun, sun.target);
  /* the shadows cover the whole map, or are drawn sharper for one town standing alone: `area`, west to south, and its height */
  const eye = new T.Matrix4();
  const spot = new T.Vector3();
  const focus = (area, high = 0) => {
    const c = sun.shadow.camera;
    Object.assign(c, SHADE);
    if (area) {
      eye.lookAt(sun.position, sun.target.position, UP).setPosition(sun.position).invert();
      const seen = [1e9, 1e9, -1e9, -1e9];
      for (const x of [area[0], area[2]])
        for (const z of [area[1], area[3]])
          for (const y of [-DEPTH, high]) {
            spot.set(x, y, z).applyMatrix4(eye);
            [seen[0], seen[1], seen[2], seen[3]] = [Math.min(seen[0], spot.x), Math.min(seen[1], spot.y), Math.max(seen[2], spot.x), Math.max(seen[3], spot.y)];
          }
      Object.assign(c, { left: seen[0] - 2, bottom: seen[1] - 2, right: seen[2] + 2, top: seen[3] + 2 });
    }
    c.updateProjectionMatrix();
  };
  const day = { sky: new T.Color('#f3f8ff'), earth: new T.Color('#a9b27c'), sun: new T.Color('#fff0d2') };
  const dusk = { sky: new T.Color('#7389b8'), earth: new T.Color('#24322b'), sun: new T.Color('#a3b9ea') };
  const set = (night) => {
    sky.color.lerpColors(day.sky, dusk.sky, night);
    sky.groundColor.lerpColors(day.earth, dusk.earth, night);
    sky.intensity = lerp(2, 0.95, night);
    sun.color.lerpColors(day.sun, dusk.sun, night);
    sun.intensity = lerp(2.1, 1, night);
  };
  return {
    set,
    focus,
    /* give the shadow picture's memory back; it is made again the next time it is drawn */
    release() {
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    },
  };
}

/* the country beyond, faint, so the towns stand out from it */
export async function country(scene, aniso, turn) {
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
  await turn();
  g.imageSmoothingQuality = 'high';
  g.drawImage(soft(far, 32), 0, 0, 1024, 1024);
  g.globalCompositeOperation = 'soft-light';
  g.globalAlpha = 0.55;
  g.drawImage(await noise(256, 40, 3, 40, 215, turn), 0, 0, 1024, 1024);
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
  const base = new T.Mesh(new T.PlaneGeometry(450, 450), fields);
  base.rotation.x = -Math.PI / 2;
  base.position.set((PAD[0] + PAD[2]) / 2, -DEPTH - 0.02, (PAD[1] + PAD[3]) / 2 + 4);
  base.receiveShadow = true;
  const plain = new T.Mesh(new T.PlaneGeometry(4000, 4000), new T.MeshBasicMaterial({ color: HAZE[0], fog: false }));
  plain.rotation.x = -Math.PI / 2;
  plain.position.y = -DEPTH - 0.5;
  /* both are drawn before anything that is see-through */
  plain.renderOrder = -2;
  base.renderOrder = -1;
  scene.add(plain, base);
  plain.visible = base.visible = false;
  const sky = new T.Color(HAZE[0]);
  const tone = new T.Color(FIELDS[0]);
  return {
    textures: [fields.map],
    /* the colour of the fields as they are lit now: a town that sinks among them fades into it */
    tone,
    light(night) {
      tone.lerpColors(FIELDS[0], FIELDS[1], night);
      /* darker than the land, so its shape shows */
      fields.color.setScalar(1 - night * 0.5);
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

/* most herds that can stand on one town: their clearings are drawn by the turf's own shader */
const MEADOWS = 6;
/* and most buildings: at night each lights the ground round it */
const LAMPS = 4;

/* Each town's block of land and its houses: only wanted in the 3D view. The ground's painting is one picture of all of it
   (`map` small, `sharp` a finer one that comes up through it by `share`), and one finer still of a town on its own
   (t.own, where `box` is the part of the whole it covers). `near` is like that again, of the ground in view from close to. */
export function lands({ groups, blank, sharp, near, cliff, grain, turn }) {
  /* one pair for all the houses there are */
  const pieces = housePieces().map((p) => ({ ...p, material: new T.MeshLambertMaterial({ flatShading: true }) }));
  const sides = new T.MeshLambertMaterial({ map: cliff });
  async function make(t) {
    const turf = new T.MeshLambertMaterial({ map: blank });
    t.meadows = Array.from({ length: MEADOWS }, () => new T.Vector4());
    t.lamps = Array.from({ length: LAMPS }, () => new T.Vector4());
    t.own = { map: { value: blank }, box: { value: new T.Vector4(0, 0, 1, 1) }, share: { value: 0 } };
    turf.onBeforeCompile = (s) => {
      s.uniforms.grain = { value: grain };
      s.uniforms.meadow = { value: t.meadows };
      s.uniforms.lamp = { value: t.lamps };
      s.uniforms.sharp = sharp.map;
      s.uniforms.share = sharp.share;
      s.uniforms.own = t.own.map;
      s.uniforms.ownBox = t.own.box;
      s.uniforms.ownShare = t.own.share;
      s.uniforms.near = near.map;
      s.uniforms.nearBox = near.box;
      s.uniforms.nearShare = near.share;
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nuniform sampler2D grain,sharp,own,near;uniform float share,ownShare,nearShare;uniform vec4 ownBox,nearBox,meadow[${MEADOWS}],lamp[${LAMPS}];`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `for(int i=0;i<${LAMPS};i++){vec4 m=lamp[i];if(m.w<=0.)continue;
            vec2 d=vec2(gq.x+${PAD[0].toFixed(1)}-m.x,${PAD[3].toFixed(1)}-gq.y-m.y);d.y/=.75;
            float t=1.-clamp(length(d)/m.z,0.,1.);
            totalEmissiveRadiance+=(diffuseColor.rgb*vec3(2.1,1.1,.42)+vec3(.15,.075,.02))*m.w*t*t*(3.-2.*t);}`,
        )
        .replace(
          '#include <map_fragment>',
          `vec4 turf=vec4(0.);
          if(ownShare<1.){
            if(share<1.)turf=texture2D(map,vMapUv);
            if(share>0.)turf=mix(turf,texture2D(sharp,vMapUv),share);}
          if(ownShare>0.)turf=mix(turf,texture2D(own,(vMapUv-ownBox.xy)*ownBox.zw),ownShare);
          if(nearShare>0.){vec2 q=(vMapUv-nearBox.xy)*nearBox.zw,e=smoothstep(vec2(0.),vec2(.03),q)*smoothstep(vec2(0.),vec2(.03),1.-q);
            turf=mix(turf,texture2D(near,q),nearShare*e.x*e.y);}
          diffuseColor*=turf;
          vec2 gq=vMapUv*vec2(${GW.toFixed(1)},${GH.toFixed(1)});
          for(int i=0;i<${MEADOWS};i++){vec4 m=meadow[i];if(m.w<=0.)continue;
            vec2 d=vec2(gq.x+${PAD[0].toFixed(1)}-m.x,${PAD[3].toFixed(1)}-gq.y-m.y);d.y/=.85;
            float t=clamp((length(d)/m.z-.45)/.55,0.,1.),a=m.w*(t<.7?mix(.95,.7,t/.7):mix(.7,0.,(t-.7)/.3));
            vec3 k=mix(vec3(.69,.804,.424),vec3(.643,.776,.4),min(1.,t/.7));
            diffuseColor.rgb=pow(mix(pow(diffuseColor.rgb,vec3(1./2.2)),k,a),vec3(2.2));}
          float gn=texture2D(grain,gq/3.1).r*.6+texture2D(grain,gq/1.13).r*.4;diffuseColor.rgb*=.62+gn*.78;`,
        );
    };
    t.mesh = new T.Mesh(await land(t, turn), [turf, sides.clone()]);
    t.mesh.castShadow = t.mesh.receiveShadow = true;
    t.mesh.userData.town = t;
    t.mesh.visible = false;
    groups[t.i].add(t.mesh);
    await turn();

    t.solid = t.homes.length
      ? pieces.map(({ geometry, colours, material }) => {
          const I = new T.InstancedMesh(geometry, material, t.homes.length);
          t.homes.forEach((q, i) => I.setColorAt(i, colour.set(colours[Math.floor(q.k * 997) % 5])));
          I.castShadow = I.receiveShadow = true;
          I.visible = false;
          groups[t.i].add(I);
          return I;
        })
      : [];
    build(t);
    await turn();
  }
  return {
    make,
    /* at night there is somebody in */
    light(night) {
      pieces[0].material.emissive.setRGB(0.3 * night, 0.17 * night, 0.055 * night);
      pieces[1].material.emissive.setRGB(0.03 * night, 0.026 * night, 0.026 * night);
    },
  };
}
const matrix = new T.Matrix4();
const colour = new T.Color();
const turn3 = new T.Quaternion();
const spot = new T.Vector3();
const size = new T.Vector3();
/* put every house in its place; one that is in a herd's way has no size */
export function build(t) {
  for (const I of t.solid || []) {
    t.homes.forEach((q, i) => {
      matrix.compose(spot.set(q.x, 0, q.y), turn3.setFromAxisAngle(UP, q.an), size.setScalar(q.up ? 0.72 + q.k * 0.26 : 0));
      I.setMatrixAt(i, matrix);
    });
    I.instanceMatrix.needsUpdate = true;
  }
  if (!t.meadows) return;
  t.meadows.forEach((m) => m.set(0, 0, 1, 0));
}

/* one town's trees and buildings, which stand on its own page too */
export function standing(t, { W, art, sizes, group, night }) {
  t.trees = cutouts(art.texture('trees'), t.wood, { sway: S.sway, night });
  t.trees.renderOrder = 2;
  t.trees.visible = false;
  /* so that those of a town that is out of sight are not drawn */
  t.trees.geometry.boundingSphere = new T.Sphere(new T.Vector3(t.c[0], 3, t.c[1]), t.reach + 9);
  t.trees.frustumCulled = true;
  group.add(t.trees);
  t.uniforms = [t.trees.material.uniforms];
  t.marks = W.marks.filter((m) => m.t === t.slug);
  for (const m of t.marks) {
    const [w, h] = sizes[m.id];
    m.W = (m.H * w) / h;
    m.mesh = cutouts(art.texture(m.id), [{ x: m.q[0], y: m.q[1], h: m.H, w: m.W, z0: -m.H * 0.012, tone: 1.02 }], { night, panes: m.panes || [] });
    m.mesh.renderOrder = 4;
    m.mesh.visible = false;
    m.pop = 1;
    m.speed = 0;
    group.add(m.mesh);
    t.uniforms.push(m.mesh.material.uniforms);
  }
}

const blob = new T.CircleGeometry(1, 18).rotateX(-Math.PI / 2);
const shade = new T.MeshBasicMaterial({ color: '#12261a', transparent: true, opacity: 0.3, depthWrite: false });
/* one herd, in its clearing. `there` is how much of it is there, 0 to 1 */
export function pasture(h, { art, group, night }) {
  h.H = COW;
  h.life = herdLife(h, rnd, 24, S.cows);
  h.there = 0;
  h.mesh = cutouts(
    art.texture('cows'),
    h.life.cows.map((c) => ({ x: c.x, y: c.y, h: COW * c.k, w: (COW * c.k * 4) / 3, z0: -0.03, tone: c.tone, cell: [0, 0, 0.25, 1 / 3] })),
    { night },
  );
  h.shade = new T.InstancedMesh(blob, shade, h.life.cows.length || 1);
  h.shade.frustumCulled = false;
  h.mesh.renderOrder = 4;
  h.mesh.visible = h.shade.visible = false;
  group.add(h.shade, h.mesh);
}

/* Cloud banks where the lines leave the map, and small ones at the edges of a town that stands alone. `stands(town)`,
   given to each frame, is how much of a town is there, or with null of the country between them. */
export function banks({ scene, W, groups, ends, aniso, night }) {
  const puff = texture(cloudPaint(), aniso);
  const puffs = [];
  /* `z` is its size; `low` sinks a big one round the end of the viaduct */
  function bank(p, z, town, low) {
    const items = [];
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4;
      const rr = (0.4 + i * 0.5) * z;
      items.push({
        x: p[0] + Math.cos(a) * rr,
        y: p[1] + Math.sin(a) * rr * 0.8 + 0.6,
        h: (5.6 + rnd(i, 2) * 2.4) * z,
        w: (9 + rnd(i, 3) * 3.4) * z,
        z0: low ? -2.6 * z : 0.25,
        flip: i % 2,
      });
    }
    items.sort((a, b) => a.y - b.y);
    const mesh = cutouts(puff, items, { cloud: true, solid: !low, sway: 0.35, night });
    mesh.renderOrder = 5;
    mesh.visible = false;
    (town ? groups[town.i] : scene).add(mesh);
    const c = { mesh, town };
    puffs.push(c);
    return c;
  }
  return {
    puffs,
    texture: puff,
    forest() {
      for (const r of W.routes) {
        if (!r.trains) continue;
        const at = [];
        if (r.n !== 'wanstead') at.push([r.len - 1, false]);
        if (r.startOpen) at.push(r.startOpen === 2 ? [1, false] : [0, true]);
        for (const [d, small] of at) {
          const p = W.where(r, d);
          /* the line to Barking does not go into London */
          ends.push({ p, small, plain: r.n === 'barking' });
          bank(p, small ? 0.62 : 1, W.townOf(p) || null, !small);
        }
      }
    },
    /* only there while the town is by itself */
    edges(t) {
      const seen = [];
      for (const r of W.routes) {
        if (!r.trains) continue;
        for (const s of r.runs) {
          if (s.t !== t) continue;
          for (const d of [s.a, s.b]) {
            const p = W.where(r, d);
            if (d < 1 || seen.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 3)) continue;
            seen.push(p);
            bank(p, 0.27, t, false).alone = true;
          }
        }
      }
    },
  };
}
