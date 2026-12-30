import { TOWN } from './wayside.js';
/* Everything that stands still: the light, the country beyond, and each town with its trees, houses, buildings and cows. */
import * as T from 'three';
import { YAW, DEPTH, GW, GH, LIT, PAD, SUN, EDGE } from './constants.js';
import { bushesOf, FOOT, SHAPES, stirring } from './bushes.js';
import { cutouts, overLines } from './cutouts.js';
import { herdLife } from './cows.js';
import { land } from './land.js';
import { MARKS, STOOD } from './monuments.js';
import { S } from './settings.js';
import { cnv, lerp, noise, rnd, soft, texture, trace } from './util.js';

/* the colour the country fades to: by day, and at night */
export const HAZE = [new T.Color('#dfe9e2'), new T.Color('#12181a')];
const FIELDS = [new T.Color('#c9d6bd'), new T.Color('#222e2c')];
const COW = 2.35;
/* how high over the country the lid under the land casts its shadow from: well over what the shadows' bias lets through */
const LID = 0.6;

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
  /* Both are drawn after the land and what stands on it, which hide most of them, so that the card paints none of them under those. And
     before the app's map and anything see-through, the plain first as the fields are blended over it. Where they are as far off as
     something drawn already, that stays */
  plain.renderOrder = 0.4;
  base.renderOrder = 0.5;
  plain.material.depthFunc = fields.depthFunc = T.LessDepth;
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
const FEET = Math.max(...MARKS.map((m) => [...MARKS, ...STOOD].filter((o) => o.t === m.t).length));
/* the painted roofs are lit at night in places this far apart, in map units */
const ROOM = 0.34;

/* Each town's block of land: only wanted in the 3D view. The ground's painting is one picture of all of it
   (`map` small, `sharp` a finer one that comes up through it by `share`), and one finer still of a town on its own
   (t.own, where `box` is the part of the whole it covers). `near` is like that again, of the ground in view from close to.
   `lip`: how much of the land's depth is seen, 1 from far off and little of it from close to, and how near that is, 0 to 1. Then the
   rounded rim is drawn in with it, so that the turf goes on to the wall, and the cut earth is a thin band that melts away at its foot */
/* `apart`: how far each other town's land is from being level with this one, 0 to 1. `shut` is 1 where the edge is a border with a town beside it */
const DRAWN_IN = (n) => `attribute vec2 rim,beside;uniform vec2 lip;uniform float apart[${n}];
float shut(){return beside.x<0.?0.:1.-max(apart[int(beside.x)],beside.y<0.?0.:apart[int(beside.y)]);}
float drawn(){return max(1.-lip.x,shut());}`;
const DRAW_IN = '#include <begin_vertex>\ntransformed.xz+=rim*drawn();transformed.y*=lip.x;';
/* The strip of the painting that a point of the edge shows. `down`: how far down the cut earth, 0 at the ground and 1 at its foot,
   and under 0 for what stands over the rim. The colours are multiplied by the transparency. How fine to read it is worked out from
   the place along and down, which does not jump where one strip gives way to the other */
const PAINTED = `float down=1.-vMapUv.y;
{float q=${EDGE.grass}+down*${1 - EDGE.grass};
  float row=step(${EDGE.rare - 1.5},mod(floor(vMapUv.x),${EDGE.rare.toFixed(1)}));
  vec2 st=vec2(vMapUv.x,(row*256.+${EDGE.pad.toFixed(1)}+q*${EDGE.row.toFixed(1)})/512.);
  vec2 flow=vec2(vMapUv.x,vMapUv.y*${((1 - EDGE.grass) * EDGE.row) / 512});
  vec4 c=textureGrad(map,st,dFdx(flow),dFdy(flow));
  diffuseColor=vec4(diffuse*pow(min(c.rgb/max(c.a,.004),vec3(1.)),vec3(2.2)),opacity*c.a);}`;
export function lands({ carve, groups, blank, sharp, near, fore, cliff, grain, dusk, lip, turn }) {
  /* What stands over the rim throws no shadow: it would be a hard dark line on the turf. And the lid under the land throws one from a little
     higher than it is: it lies on the country, too near it to shade it, and the shadow would be only the walls', an outline of the land */
  const casts = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
  casts.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed.y=clamp(transformed.y,${(LID - DEPTH).toFixed(2)},0.);`);
  };
  const edge = (apart) => {
    const m = new T.MeshLambertMaterial({ map: cliff, transparent: true });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { lip, apart, grain: { value: grain } });
      /* at a border with a town that lies level there is nothing over the rim */
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${DRAWN_IN(groups.length)}`)
        .replace('#include <begin_vertex>', `${DRAW_IN}\nif(position.y>0.)transformed.y*=1.-shut();`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 lip;uniform sampler2D grain;').replace(
        '#include <map_fragment>',
        `${PAINTED}
        float close=smoothstep(.12,.62,lip.y);
        if(close>0.){
          /* along the wall and down it, in map units, and how far down the lip that is, 0 to 1 */
          vec2 at=vec2(vMapUv.x*${EDGE.long.toFixed(3)},down*${DEPTH.toFixed(1)}*lip.x);
          float wave=texture2D(grain,vec2(at.x*.9,.37)).r-.5,fine=texture2D(grain,at*3.1).r-.5,seam=texture2D(grain,vec2(at.x*.22,down*.21+.1)).r-.5;
          float turf=smoothstep(.055,-.055,down-.25-wave*.09);
          vec3 grass=mix(vec3(.42,.545,.2),vec3(.2,.325,.082),smoothstep(0.,.27,down))*(1.+fine*.35);
          vec3 earth=mix(vec3(.105,.062,.03),vec3(.29,.185,.088),smoothstep(.24,.42,down))*(1.+fine*.5+seam*.7);
          vec3 c=mix(earth,grass,turf);
          /* its foot: a soft shade that goes over into the country beyond */
          float foot=smoothstep(.56,.74,down);
          c=mix(c,vec3(.035,.045,.03),foot*.75);
          diffuseColor=vec4(mix(diffuseColor.rgb,c,close),mix(diffuseColor.a,down<0.?0.:mix(1.,.42*smoothstep(1.,.62,down),foot),close));}
        if(diffuseColor.a<.02)discard;`,
      );
    };
    return m;
  };
  async function make(t) {
    /* where the edge goes from drawn in to not, a thin piece of the turf can be turned over: it is seen all the same */
    const turf = new T.MeshLambertMaterial({ map: blank, side: T.DoubleSide, shadowSide: T.BackSide });
    t.grazed = { map: { value: nowhere }, box: { value: new T.Vector4() }, near: { value: 0 }, of: '' };
    /* each building's own, at its `order`; `cast` is what the card is handed of them for a frame (`footing`) */
    t.feet = Array.from({ length: FEET }, () => new T.Vector4());
    t.lies = Array.from({ length: FEET }, () => new T.Vector2(1, 0));
    t.cast = { feet: t.feet.map((v) => v.clone()), lies: t.lies.map((v) => v.clone()), shod: { value: 0 } };
    t.close = { value: 0 };
    /* how many of the shadows at the foot of buildings there are to draw: a town that stands by itself has more (map.js) */
    t.shod ||= { value: 0 };
    t.apart = { value: new Array(groups.length).fill(0) };
    t.own = { map: { value: blank }, box: { value: new T.Vector4(0, 0, 1, 1) }, share: { value: 0 } };
    turf.onBeforeCompile = (s) => {
      s.uniforms.grain = { value: grain };
      s.uniforms.grazed = t.grazed.map;
      s.uniforms.grazedBox = t.grazed.box;
      s.uniforms.grazedNear = t.grazed.near;
      s.uniforms.foot = { value: t.cast.feet };
      s.uniforms.lies = { value: t.cast.lies };
      s.uniforms.shod = t.cast.shod;
      s.uniforms.dusk = dusk;
      s.uniforms.sharp = sharp.map;
      s.uniforms.share = sharp.share;
      s.uniforms.own = t.own.map;
      s.uniforms.ownBox = t.own.box;
      s.uniforms.ownShare = t.own.share;
      s.uniforms.near = near.map;
      s.uniforms.nearBox = near.box;
      s.uniforms.nearTex = near.tex;
      s.uniforms.nearEdge = near.edge;
      s.uniforms.nearShare = t.close;
      s.uniforms.fore = fore.map;
      s.uniforms.foreBox = fore.box;
      s.uniforms.foreTex = fore.tex;
      s.uniforms.foreShare = fore.share;
      Object.assign(s.uniforms, { lip, apart: t.apart, carve });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${DRAWN_IN(groups.length)}\nattribute vec2 hole;uniform float carve;\nvarying float vUnder;`)
        /* the lid under the land, which is there for its shadow: seen through the ragged foot of the cut earth it would be turf */
        .replace('#include <project_vertex>', `#include <project_vertex>\nvUnder=step(position.y,${(0.01 - DEPTH).toFixed(2)});`)
        /* the turf is flat up to a border that is shut */
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal=mix(objectNormal,vec3(0.,1.,0.),shut());')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv+=rim*vec2(${(1 / GW).toFixed(8)},${(-1 / GH).toFixed(8)})*drawn();\nvMapUv-=hole*(1.-carve)*vec2(${(1 / GW).toFixed(8)},${(-1 / GH).toFixed(8)});`)
        .replace('#include <begin_vertex>', `${DRAW_IN}\ntransformed.xz-=hole*(1.-carve);`);
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nvarying float vUnder;\nuniform sampler2D grain,sharp,own,near,fore,grazed;uniform float share,ownShare,nearShare,nearEdge,foreShare,grazedNear,dusk;float lamps;uniform vec4 ownBox,nearBox,nearTex,foreBox,foreTex,grazedBox,foot[${FEET}];uniform vec2 lies[${FEET}];uniform int shod;
          /* The painting of all the land is made smaller as it is, and only then turned into light, as the live houses and trees are. Of two sizes of
             it the larger is taken for longer, or its roofs would run into the streets */
          vec4 painted(sampler2D from,vec2 at){vec4 c=texture2D(from,at,-.6);return vec4(mix(pow(c.rgb*.9478672986+.0521327014,vec3(2.4)),c.rgb*.0773993808,vec3(lessThanEqual(c.rgb,vec3(.04045)))),1.);}`,
        )
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nif(!gl_FrontFacing){if(vUnder>.99)discard;normal=-normal;}')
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
          if(nearShare>0.){vec2 q=(vMapUv-nearBox.xy)*nearBox.zw,e=smoothstep(vec2(0.),vec2(nearEdge),q)*smoothstep(vec2(0.),vec2(nearEdge),1.-q);
            turf=mix(turf,texture2D(near,vMapUv*nearTex.zw+nearTex.xy),nearShare*e.x*e.y);
            /* and what one looks at, finer still: it goes over into that one along its edge */
            if(foreShare>0.){q=(vMapUv-foreBox.xy)*foreBox.zw;e=smoothstep(vec2(0.),vec2(.14),q)*smoothstep(vec2(0.),vec2(.14),1.-q);
              turf=mix(turf,texture2D(fore,vMapUv*foreTex.zw+foreTex.xy),nearShare*foreShare*e.x*e.y);}}
          /* water is the bluest there is, and the light of the night is blue: without this it would shine out of the dark land */
          turf.rgb*=mix(vec3(1.),vec3(1.05,.84,.56),dusk*smoothstep(.02,.16,turf.b-turf.r*1.15));
          diffuseColor*=turf;
          vec2 gq=vMapUv*vec2(${GW.toFixed(1)},${GH.toFixed(1)});
          /* the pastures the herds are in, a fresher green than the ground round them */
          float graze=texture2D(grazed,(vec2(gq.x+${PAD[0].toFixed(1)},${PAD[3].toFixed(1)}-gq.y)-grazedBox.xy)*grazedBox.zw).r*mix(.8,.4,grazedNear);
          diffuseColor.rgb=pow(mix(pow(diffuseColor.rgb,vec3(1./2.2)),vec3(.69,.804,.424),graze),vec3(2.2));
          /* the shadow at the foot of a building, which goes, shrinks and lies with it */
          for(int i=0;i<${FEET};i++){if(i>=shod)break;vec4 m=foot[i];
            vec2 d=vec2(gq.x+${PAD[0].toFixed(1)}-m.x,${PAD[3].toFixed(1)}-gq.y-m.y);
            /* none of it reaches 1.3 of its size from the foot */
            if(dot(d,d)>=m.z*m.z*1.7)continue;
            d=vec2(dot(d,lies[i])-m.z*.3,dot(d,vec2(-lies[i].y,lies[i].x))/.5);
            float far2=dot(d,d);if(far2>=m.z*m.z)continue;
            float k=1.-sqrt(far2)/m.z;diffuseColor.rgb*=1.-m.w*k*k*(3.-2.*k);}
          float gn=texture2D(grain,gq/3.1).r*.6+texture2D(grain,gq/1.13).r*.4;diffuseColor.rgb*=.62+gn*.78;`,
        );
    };
    t.mesh = new T.Mesh(await land(t, turn), [turf, edge(t.apart)]);
    t.mesh.castShadow = t.mesh.receiveShadow = true;
    t.mesh.customDepthMaterial = casts;
    t.mesh.userData.town = t;
    t.mesh.visible = false;
    groups[t.i].add(t.mesh);
    await turn();

    t.laid = true;
    await turn();
  }
  return { make };
}
const seen = new T.Frustum();
const through = new T.Matrix4();
const round = new T.Sphere();
/* Each pixel of the turf is tried against every shadow at a foot that the card is handed, so it is handed only those that can show in this
   frame: of the towns that are drawn, those with some size and strength whose ground is in the view. Returns how many */
export function footing(towns, groups, cam) {
  cam.updateMatrixWorld();
  seen.setFromProjectionMatrix(through.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  let all = 0;
  for (const t of towns) {
    if (!t.cast || !t.mesh?.visible || !groups[t.i].visible) continue;
    let n = 0;
    for (let i = 0; i < t.shod.value; i++) {
      const m = t.feet[i];
      if (!(m.z > 0 && m.w > 0)) continue;
      round.center.set(m.x, groups[t.i].position.y, m.y);
      round.radius = m.z * 1.5 + 0.2;
      if (!seen.intersectsSphere(round)) continue;
      t.cast.feet[n].copy(m);
      t.cast.lies[n++].copy(t.lies[i]);
    }
    t.cast.shod.value = n;
    all += n;
  }
  return all;
}
/* one town's trees and buildings, which stand on its own page too */
export function standing(t, { W, art, sizes, group, night, thin }) {
  t.sprouts = { value: new T.Vector3(...t.c, 99) };
  for (const q of t.wood) q.wild = q.wood && !q.flat ? 1 : TOWN;
  t.trees = cutouts(art.texture('trees'), t.wood, { sway: S.sway, night, sprouts: t.sprouts, thin });
  t.trees.userData.way = thin?.way;
  t.trees.renderOrder = 2;
  t.trees.visible = false;
  /* so that those of a town that is out of sight are not drawn */
  t.trees.geometry.boundingSphere = new T.Sphere(new T.Vector3(t.c[0], 3, t.c[1]), t.reach + 9);
  t.trees.frustumCulled = true;
  group.add(t.trees);
  t.uniforms = [t.trees.material.uniforms];
  t.marks = W.marks.filter((m) => m.t === t.slug);
  for (const m of t.marks) {
    building(m, { art, sizes, group, night, wind: t.trees.material.uniforms, inWater: W.inWater });
    /* standing, unless the first frame has it not there at all (map.js `growing`) */
    Object.assign(m, { pop: 1, fresh: true });
    t.uniforms.push(m.mesh.material.uniforms);
  }
  (t.shod ||= { value: 0 }).value = t.marks.length;
}
/* one painted building, with its bushes, not yet to be seen */
export function building(m, { art, sizes, group, night, wind, inWater }) {
  /* a fountain has no painting (fountains.js): what carries its shape is as wide as that */
  const [w, h] = m.fountain ? [m.shape, 1] : sizes[m.pic];
  m.W = (m.H * w) / h;
  m.mesh = cutouts(art.texture(m.pic), [{ x: m.q[0], y: m.q[1], h: m.H, w: m.W, z0: -m.H * 0.012, tone: 1.02 }], { night, panes: m.panes || [] });
  m.mesh.renderOrder = 4;
  m.mesh.visible = false;
  m.speed = 0;
  group.add(m.mesh);
  if (!m.fountain && m.k !== "memorial") bushed(m, { art, night, wind, inWater });
}
/* What shares a building's size, bounce, ripple and light with it: its bushes grow and go as it does. The wind is the trees' */
const WITH = ['dim', 'grow', 'away', 'keep', 'kick', 'amp', 'from', 'rip', 'lean', 'pop', 'give', 'heading'];
function bushed(m, { art, night, wind, inWater }) {
  /* one that would stand in a pond or a lake beside its building, along the camera's right, is left out */
  const list = bushesOf(m).filter((b) => !inWater(m.stand[0] + Math.cos(YAW) * b.x * m.W, m.stand[1] - Math.sin(YAW) * b.x * m.W, 0.03));
  if (!list.length) return;
  const about = Object.fromEntries(WITH.map((k) => [k, m.mesh.material.uniforms[k]]));
  const items = list.map((b) => {
    const square = (b.h * m.H) / SHAPES[b.kind].tall;
    return { x: m.q[0], y: m.q[1], h: square, w: square, tone: 1.02, flip: b.flip, cell: [b.kind / 3, 0, 1 / 3, 1], off: [b.x * m.W, b.y * m.H - FOOT * square, (b.back ? -0.02 : 0.04) * m.H] };
  });
  m.bushes = cutouts(art.texture('bushes'), items, { night, about: { ...about, time: wind.time, sway: wind.sway } });
  /* they are its child, so they are there only while it is, and go up with its bounce */
  m.bushes.renderOrder = 4;
  m.bushes.geometry.boundingSphere = m.mesh.geometry.boundingSphere = new T.Sphere();
  m.mesh.add(m.bushes);
  m.bushes.userData = { stir: stirring(list), sizes: items.map((i) => i.h) };
}

/* Each bush's own part of the building's bounce (bushes.js), in what is sent of it anyway: its width and its height. Their
   feet stay on the ground while the building hops. How much they still move, in map units. `still`: reduced motion */
export function rustle(m, dt, still) {
  const u = m.mesh.material.uniforms;
  m.bushes.position.y = -m.mesh.position.y;
  const since = u.kick.value - Math.hypot(m.q[0] - u.from.value.x, m.q[1] - u.from.value.y) * u.rip.value.x;
  const kick = since > 0 ? u.amp.value * Math.exp(-since * u.rip.value.y) * Math.sin(since * u.rip.value.z) : 0;
  const lead = u.pop.value * (1 + u.give.value + kick);
  const { stir, sizes } = m.bushes.userData;
  const now = still ? null : stir.step(lead, dt);
  /* with no movement wanted they are put to their own sizes once */
  if (now ? now.changed || m.bushes.userData.flat : !m.bushes.userData.flat) {
    const { at, more } = m.bushes.geometry.attributes;
    sizes.forEach((h, i) => {
      at.setW(i, h * (now ? now.sizes[i][1] : 1));
      more.setX(i, h * (now ? now.sizes[i][0] : 1));
    });
    at.needsUpdate = more.needsUpdate = true;
    /* its shape places them by their height (shaped.js) */
    if (m.solid) m.solid.put = null;
  }
  m.bushes.userData.flat = !now;
  return now ? now.moving * m.H : 0;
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
  overLines(h.mesh);
  h.mesh.visible = h.shade.visible = false;
  group.add(h.shade, h.mesh);
}
