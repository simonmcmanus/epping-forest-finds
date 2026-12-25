/* Everything that stands still: the light, the country beyond, and each town with its trees, houses, buildings and cows. */
import * as T from 'three';
import { DEPTH, GW, GH, LIT, PAD, SUN } from './constants.js';
import { cutouts } from './cutouts.js';
import { herdLife } from './cows.js';
import { land } from './land.js';
import { ENDS, LOW, cut, placed, shades } from './clouds.js';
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
  let dark = 0;
  const tone = new T.Color(FIELDS[0]);
  return {
    textures: [fields.map],
    /* the colour of the fields as they are lit now: a town that sinks among them fades into it */
    tone,
    light(night) {
      dark = night;
      tone.lerpColors(FIELDS[0], FIELDS[1], night);
      /* darker than the land, so its shape shows */
      fields.color.setScalar(1 - night * 0.5);
      sky.lerpColors(HAZE[0], HAZE[1], night);
      plain.material.color.copy(sky);
      scene.fog.color.copy(sky);
    },
    /* From close to a raised town the fields far under it, and its shadow on them, fade into the haze: 0 to 1. Less so at night, when the
       haze is darker than they are and the edge of the land would be lost in it */
    calm(v) {
      fields.opacity = 1 - lerp(0.72, 0.25, dark) * v;
    },
    /* with it hidden the canvas is clear glass over the app's map */
    show(on) {
      plain.visible = base.visible = on;
      scene.background = on ? sky : null;
    },
  };
}

/* a town that has no herd (meadows.js) */
export const nowhere = new T.DataTexture(new Uint8Array(4), 1, 1);
nowhere.needsUpdate = true;
/* most buildings of a town: each has a shadow at its foot */
const FEET = 4;
/* the painted roofs are lit at night in places this far apart, in map units */
const ROOM = 0.34;

/* Each town's block of land: only wanted in the 3D view. The ground's painting is one picture of all of it
   (`map` small, `sharp` a finer one that comes up through it by `share`), and one finer still of a town on its own
   (t.own, where `box` is the part of the whole it covers). `near` is like that again, of the ground in view from close to.
   `lip`: how much of the land's depth is seen, 1 from far off and little of it from close to, and how near that is, 0 to 1. Then the
   rounded rim is drawn in with it, so that the turf goes on to the wall, and the cut earth is a thin band that melts away at its foot */
const DRAWN_IN = 'attribute vec2 rim;uniform vec2 lip;';
const DRAW_IN = '#include <begin_vertex>\ntransformed.xz+=rim*(1.-lip.x);transformed.y*=lip.x;';
export function lands({ groups, blank, sharp, near, fore, cliff, grain, dusk, lip, turn }) {
  const edge = () => {
    const m = new T.MeshLambertMaterial({ map: cliff, transparent: true });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { lip, grain: { value: grain } });
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${DRAWN_IN}`).replace('#include <begin_vertex>', DRAW_IN);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 lip;uniform sampler2D grain;').replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float close=smoothstep(.12,.62,lip.y);
        if(close>0.){
          /* along the wall and down it, in map units, and how far down the lip that is, 0 to 1 */
          vec2 at=vec2(vMapUv.x*17.,(1.-vMapUv.y)*${DEPTH.toFixed(1)}*lip.x);float down=1.-vMapUv.y;
          float wave=texture2D(grain,vec2(at.x*.9,.37)).r-.5,fine=texture2D(grain,at*3.1).r-.5,seam=texture2D(grain,vec2(at.x*.22,down*.21+.1)).r-.5;
          float turf=smoothstep(.055,-.055,down-.25-wave*.09);
          vec3 grass=mix(vec3(.42,.545,.2),vec3(.2,.325,.082),smoothstep(0.,.27,down))*(1.+fine*.35);
          vec3 earth=mix(vec3(.105,.062,.03),vec3(.29,.185,.088),smoothstep(.24,.42,down))*(1.+fine*.5+seam*.7);
          vec3 c=mix(earth,grass,turf);
          /* its foot: a soft shade that goes over into the country beyond */
          float foot=smoothstep(.56,.74,down);
          c=mix(c,vec3(.035,.045,.03),foot*.75);
          diffuseColor=vec4(mix(diffuseColor.rgb,c,close),mix(1.,mix(1.,.42*smoothstep(1.,.62,down),foot),close));}`,
      );
    };
    return m;
  };
  async function make(t) {
    const turf = new T.MeshLambertMaterial({ map: blank });
    t.grazed = { map: { value: nowhere }, box: { value: new T.Vector4() }, near: { value: 0 }, of: '' };
    t.feet = Array.from({ length: FEET }, () => new T.Vector4());
    t.lies = Array.from({ length: FEET }, () => new T.Vector2(1, 0));
    t.close = { value: 0 };
    t.own = { map: { value: blank }, box: { value: new T.Vector4(0, 0, 1, 1) }, share: { value: 0 } };
    turf.onBeforeCompile = (s) => {
      s.uniforms.grain = { value: grain };
      s.uniforms.grazed = t.grazed.map;
      s.uniforms.grazedBox = t.grazed.box;
      s.uniforms.grazedNear = t.grazed.near;
      s.uniforms.foot = { value: t.feet };
      s.uniforms.lies = { value: t.lies };
      s.uniforms.dusk = dusk;
      s.uniforms.sharp = sharp.map;
      s.uniforms.share = sharp.share;
      s.uniforms.own = t.own.map;
      s.uniforms.ownBox = t.own.box;
      s.uniforms.ownShare = t.own.share;
      s.uniforms.near = near.map;
      s.uniforms.nearBox = near.box;
      s.uniforms.nearShare = t.close;
      s.uniforms.fore = fore.map;
      s.uniforms.foreBox = fore.box;
      s.uniforms.foreShare = fore.share;
      s.uniforms.lip = lip;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${DRAWN_IN}`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv+=rim*vec2(${(1 / GW).toFixed(8)},${(-1 / GH).toFixed(8)})*(1.-lip.x);`)
        .replace('#include <begin_vertex>', DRAW_IN);
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nuniform sampler2D grain,sharp,own,near,fore,grazed;uniform float share,ownShare,nearShare,foreShare,grazedNear,dusk;float lamps;uniform vec4 ownBox,nearBox,foreBox,grazedBox,foot[${FEET}];uniform vec2 lies[${FEET}];
          /* The painting of all the land is made smaller as it is, and only then turned into light, as the live houses and trees are. Of two sizes of
             it the larger is taken for longer, or its roofs would run into the streets */
          vec4 painted(sampler2D from,vec2 at){vec4 c=texture2D(from,at,-.6);return vec4(mix(pow(c.rgb*.9478672986+.0521327014,vec3(2.4)),c.rgb*.0773993808,vec3(lessThanEqual(c.rgb,vec3(.04045)))),1.);}`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          'totalEmissiveRadiance+=lamps*vec3(.33,.28,.14);',
        )
        .replace(
          '#include <map_fragment>',
          `vec4 turf=vec4(0.);
          if(ownShare<1.){
            if(share<1.)turf=painted(map,vMapUv);
            if(share>0.)turf=mix(turf,painted(sharp,vMapUv),share);}
          /* at night a window here and there is lit among the painted roofs, as in the live houses: a roof is redder than it is green */
          lamps=0.;
          if(dusk>0.&&ownShare<1.){vec2 seen=sqrt(turf.rg),room=vMapUv*vec2(${(GW / ROOM).toFixed(1)},${(GH / ROOM).toFixed(1)}),in1=fract(room)-.5;
            lamps=dusk*(1.-ownShare)*(1.-nearShare)*smoothstep(.05,.17,seen.x-seen.y)*step(.86,fract(sin(dot(floor(room),vec2(12.9,78.2)))*4375.5))*smoothstep(.5,.2,length(in1));}
          if(ownShare>0.)turf=mix(turf,texture2D(own,(vMapUv-ownBox.xy)*ownBox.zw),ownShare);
          if(nearShare>0.){vec2 q=(vMapUv-nearBox.xy)*nearBox.zw,e=smoothstep(vec2(0.),vec2(.03),q)*smoothstep(vec2(0.),vec2(.03),1.-q);
            turf=mix(turf,texture2D(near,q),nearShare*e.x*e.y);
            /* and what one looks at, finer still: it goes over into that one along its edge */
            if(foreShare>0.){q=(vMapUv-foreBox.xy)*foreBox.zw;e=smoothstep(vec2(0.),vec2(.14),q)*smoothstep(vec2(0.),vec2(.14),1.-q);
              turf=mix(turf,texture2D(fore,q),nearShare*foreShare*e.x*e.y);}}
          /* water is the bluest there is, and the light of the night is blue: without this it would shine out of the dark land */
          turf.rgb*=mix(vec3(1.),vec3(1.05,.84,.56),dusk*smoothstep(.02,.16,turf.b-turf.r*1.15));
          diffuseColor*=turf;
          vec2 gq=vMapUv*vec2(${GW.toFixed(1)},${GH.toFixed(1)});
          /* the pastures the herds are in, a fresher green than the ground round them */
          float graze=texture2D(grazed,(vec2(gq.x+${PAD[0].toFixed(1)},${PAD[3].toFixed(1)}-gq.y)-grazedBox.xy)*grazedBox.zw).r*mix(.8,.4,grazedNear);
          diffuseColor.rgb=pow(mix(pow(diffuseColor.rgb,vec3(1./2.2)),vec3(.69,.804,.424),graze),vec3(2.2));
          /* the shadow at the foot of a building, which goes, shrinks and lies with it */
          for(int i=0;i<${FEET};i++){vec4 m=foot[i];if(m.w<=0.)continue;
            vec2 d=vec2(gq.x+${PAD[0].toFixed(1)}-m.x,${PAD[3].toFixed(1)}-gq.y-m.y);d=vec2(dot(d,lies[i])-m.z*.3,dot(d,vec2(-lies[i].y,lies[i].x))/.5);
            float k=1.-clamp(length(d)/m.z,0.,1.);diffuseColor.rgb*=1.-m.w*k*k*(3.-2.*k);}
          float gn=texture2D(grain,gq/3.1).r*.6+texture2D(grain,gq/1.13).r*.4;diffuseColor.rgb*=.62+gn*.78;`,
        );
    };
    t.mesh = new T.Mesh(await land(t, turn), [turf, edge()]);
    t.mesh.castShadow = t.mesh.receiveShadow = true;
    t.mesh.userData.town = t;
    t.mesh.visible = false;
    groups[t.i].add(t.mesh);
    await turn();

    t.laid = true;
    await turn();
  }
  return { make };
}
/* one town's trees and buildings, which stand on its own page too */
export function standing(t, { W, art, sizes, group, night }) {
  t.sprouts = { value: new T.Vector3(...t.c, 99) };
  t.trees = cutouts(art.texture('trees'), t.wood, { sway: S.sway, night, sprouts: t.sprouts });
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
/* one herd, in its pasture. `there` is how much of it is there, 0 to 1 */
export function pasture(h, { art, group, night }) {
  h.H = COW;
  h.life = herdLife(h, rnd);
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

/* The clouds where the lines leave the map, and small ones at the edges of a town that stands alone (clouds.js). `ends` is given
   where each line ends, its clouds, and where the sign under them goes. `drift`: how far a cloud moves to either side */
const DRIFT = 0.55;
export function banks({ scene, W, groups, ends, art, night }) {
  const puffs = [];
  function put(items, order, town, before) {
    const alone = !!town;
    items.sort((a, b) => a.y - b.y);
    const mesh = cutouts(art.texture('clouds'), items, { cloud: true, solid: true, sway: DRIFT * (alone ? 0.4 : 1), before, night });
    mesh.renderOrder = order;
    mesh.visible = false;
    (town ? groups[town.i] : scene).add(mesh);
    puffs.push({ mesh, town, alone });
    return mesh.material.uniforms.time;
  }
  return {
    puffs,
    /* all of them are two drawings: what is behind the lines, with the shade under them, and what is in front. The moving
       clock of each is the answer */
    forest() {
      const [under, behind, front] = [[], [], []];
      for (const r of W.routes) {
        if (!r.trains) continue;
        const at = [];
        /* the branch has its south end with the main line's */
        if (r.n !== 'wanstead') at.push([r.len, r.n]);
        if (r.startOpen) at.push([0, r.n === 'wanstead' ? r.n : 'west']);
        for (const [d, name] of at) {
          const p = W.where(r, d);
          const e = ENDS[name];
          const clouds = [...placed(p, e.behind, LOW), ...placed(p, e.front, LOW)];
          under.push(...shades(p, [...e.behind, ...e.front]));
          behind.push(...clouds.slice(0, e.behind.length));
          front.push(...clouds.slice(e.behind.length));
          ends.push({ p, clouds, sign: e.sign && placed(p, [['shade', ...e.sign, 1, 1]], LOW)[0] });
        }
      }
      under.sort((a, b) => a.y - b.y);
      behind.sort((a, b) => a.y - b.y);
      return [put([...under, ...behind], -0.5, null, 0), put(front, 5, null, 5)];
    },
    /* only there while the town is by itself */
    edges(t) {
      const seen = [];
      const items = [];
      for (const r of W.routes) {
        if (!r.trains) continue;
        for (const s of r.runs) {
          if (s.t !== t) continue;
          for (const [d, on] of [[s.a, -1], [s.b, 1]]) {
            const p = W.where(r, d);
            if (d < 1 || seen.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 3)) continue;
            seen.push(p);
            const q = W.where(r, d - on * 0.8);
            const l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
            items.push(...cut(p, [(p[0] - q[0]) / l, (p[1] - q[1]) / l], seen.length));
          }
        }
      }
      return items.length ? [put(items, 5, t, 2)] : [];
    },
  };
}
