/* A painted pub or church of which there are front, side and back pictures stands as a simple 3D shape of them in place of its painting: walls,
   roof and chimneys (places-map/data/shapes.json, made by scripts/build-pub-shapes.js). A pub's front is to its nearest road
   (heading.js); a church has its own heading (scripts/lib/church-shape.js). Either is turned further by `turnDegrees` in data/places-map/buildings.json. Its mesh is a child of the painting's, so it is there, hops and
   goes as that does; the painting itself is not drawn meanwhile. Over the app's map, and where its sheet does not come, the painting
   stays. Its sheet is fetched and given back with its town (map.js). A main building stands so only while its town is raised. */
import * as T from 'three';
import SHAPES from 'places-map:shapes';
import { DUSK } from './cutouts.js';
import { FOOT } from './bushes.js';
import { SHAPE_SIZE } from './stature.js';

/* the picture's name (pictures.js) of this one's sheet, if it has one and is not to be drawn flat (buildings.js) */
export const shapeSheet = (m) => (SHAPES[m.id] && !m.flat ? `shaped/${m.id}` : null);

export function solid(m, { art, night }) {
  const shape = SHAPES[m.id];
  const at = [], uv = [], tone = [];
  for (const [shade, ...corners] of shape.faces) {
    for (let i = 1; i + 1 < corners.length / 5; i++) {
      for (const k of [0, i, i + 1]) {
        const [x, y, z, u, v] = corners.slice(k * 5, k * 5 + 5);
        at.push(x, y, z);
        uv.push(u, v);
        tone.push(shade);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute('tone', new T.Float32BufferAttribute(tone, 1));
  /* the middle of the whole of it, wings and all, stands on its spot, which is what the eye takes it to be on */
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox;
  geo.translate(-(min.x + max.x) / 2, 0, -(min.z + max.z) / 2);
  geo.computeBoundingSphere();
  const u = m.mesh.material.uniforms;
  const mat = new T.ShaderMaterial({
    uniforms: { map: { value: art.texture(shapeSheet(m)) }, dim: u.dim, night },
    side: T.DoubleSide,
    alphaToCoverage: true,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.ZeroFactor,
    blendSrcAlpha: T.OneFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: `attribute float tone;varying vec2 vUv;varying float shade,hh;
      void main(){vUv=uv;shade=tone;hh=position.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform sampler2D map;uniform float dim,night;varying vec2 vUv;varying float shade,hh;vec4 c;
      float glass(){return 0.;}
      void main(){c=texture2D(map,vUv);float a=clamp((c.a-.42)/max(fwidth(c.a),.0001)+.5,0.,1.);if(a<.02)discard;
      vec3 k=c.rgb*shade*1.02;k*=mix(.72,1.06,smoothstep(0.,.45,hh));k=mix(k,k*vec3(.62,.72,.74),dim);k=${DUSK};gl_FragColor=vec4(k,a);
#include <colorspace_fragment>
      }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.renderOrder = 4;
  mesh.visible = false;
  m.mesh.add(mesh);
  const off = m.bushes && Float32Array.from(m.bushes.geometry.attributes.off.array);
  m.solid = { mesh, shape, off, on: false };
  swing(m);
}

/* as far round as it is to stand, also when the owner's turn comes later (buildings.js): its bushes are put about it again */
export function swing(m) {
  m.solid.heading = ((m.solid.shape.heading - (m.spin || 0)) * Math.PI) / 180;
  m.solid.put = null;
}

/* a place of the shape, in its own heights, as it is turned: how far east and south of its foot */
const turned = (heading, x, z) => [x * Math.cos(heading) + z * Math.sin(heading), z * Math.cos(heading) - x * Math.sin(heading)];

/* Once a frame, after the painting is placed (map.js): `on` while its shape is to be seen in place of it. True while it is */
export function pose(m, on) {
  const { mesh, shape, heading, off } = m.solid;
  if (m.solid.on !== on) {
    m.solid.on = mesh.visible = on;
    m.solid.put = null;
    if (m.bushes) m.bushes.userData.put = null;
    m.mesh.material.visible = !on;
    if (m.bushes && !on) {
      m.bushes.geometry.attributes.off.array.set(off);
      m.bushes.geometry.attributes.off.needsUpdate = true;
    }
  }
  if (!on) return false;
  const u = m.mesh.material.uniforms;
  const size = Math.max(u.pop.value, 0) * m.H * (shape.size ?? SHAPE_SIZE);
  const give = u.give.value;
  mesh.position.set(m.q[0], -0.004, m.q[1]);
  mesh.rotation.y = heading;
  mesh.scale.set(size * (1 - give), size * (1 + give), size * (1 - give));
  /* what its bushes were last put about: compared as numbers, as this is asked in every frame */
  const was = m.solid.put;
  if (m.bushes && !(was && was[0] === m.q[0] && was[1] === m.q[1] && was[2] === size)) {
    m.solid.put = [m.q[0], m.q[1], size];
    /* its bushes stand about its corners, on the ground, and not about the painting's */
    const { at, off: by } = m.bushes.geometry.attributes;
    for (let i = 0; i < at.count; i++) {
      const [side, back] = [Math.sign(off[i * 3]) || 1, off[i * 3 + 2] < 0];
      const [x, z] = turned(heading, side * (shape.wide / 2 + 0.03), back ? -shape.deep * 0.3 : shape.deep / 2 + 0.05);
      at.setXYZ(i, m.q[0] + x * size, 0, m.q[1] + z * size);
      by.setXYZ(i, 0, -FOOT * at.getW(i), 0);
    }
    at.needsUpdate = by.needsUpdate = true;
  }
  return true;
}

/* the painting again for good, where a late buildings.json says it is to be flat: the shape goes (map.js) */
export function unshape(m) {
  pose(m, false);
  const { mesh } = m.solid;
  m.mesh.remove(mesh);
  mesh.geometry.dispose();
  mesh.material.dispose();
  m.solid = null;
}

/* the corners of the box it takes, [x, y, z] on its town's land, for taps */
export function shapeBox(m) {
  const { mesh, shape, heading } = m.solid;
  const [wide, high] = [mesh.scale.x, mesh.scale.y];
  return [-0.5, 0.5].flatMap((i) => [-0.5, 0.5].flatMap((k) => {
    const [x, z] = turned(heading, i * shape.wide * wide, k * shape.deep * wide);
    return [[m.q[0] + x, 0, m.q[1] + z], [m.q[0] + x, shape.high * high * 0.85, m.q[1] + z]];
  }));
}

/* how long its shadow is, and along what: the front wall's way (scenery.js) */
export const shadow = (m) => ({ wide: m.solid.shape.wide * m.solid.mesh.scale.x * 1.2, along: [Math.cos(m.solid.heading), -Math.sin(m.solid.heading)] });
