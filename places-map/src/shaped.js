/* A painted pub or church of which there are front, side and back pictures stands as a simple 3D shape of them in place of its painting: walls,
   roof and chimneys (places-map/data/shapes.json, made by scripts/build-pub-shapes.js). A pub's front is to its nearest road
   (heading.js); a church has its own heading (scripts/lib/church-shape.js). Either is turned further by `turnDegrees` in data/places-map/buildings.json. Its mesh is a child of the painting's, so it is there, hops and
   goes as that does; the painting itself is not drawn meanwhile. Over the app's map, and where its sheet or its faces do not come, the
   painting stays. Its sheet is fetched and given back with its town (map.js). The bundle has each shape's sizes and heading; the faces
   are in a file for each town, data/places-map/shapes/, which comes with the first of the town's sheets and is kept. A main building stands so only while its town is raised, except those that
   stand over the whole forest (monuments.js), whose faces the bundle has. */
import * as T from 'three';
import SHAPES from 'places-map:shapes';
import { LOCALS, MARKS } from './monuments.js';
import { DUSK } from './cutouts.js';
import { AHEAD, mesh as modelled } from './fountains.js';
import { FOOT } from './bushes.js';
import { SHAPE_SIZE, towerHeight } from './stature.js';
import { GATEHOUSE, brickRoof, gatehouseFace, landmarkDetail, rangePosition } from './landmark-detail.js';

/* the picture's name (pictures.js) of this one's sheet, if it has one and is not to be drawn flat (buildings.js) */
export const shapeSheet = (m) => (m.fountain ? m.pic : SHAPES[m.id] && !m.flat ? `shaped/${m.id}` : null);

/* how wide a building's shape is for its height as seen from anywhere, and that height against its painting's */
export const measured = (m) => {
  const { wide, deep, size = SHAPE_SIZE } = SHAPES[m.id];
  return { wide: Math.max(wide, deep), size };
};

/* and how far it reaches across the view and towards us, seen from `yaw`, and up, all for a size of 1 */
export function spread(m, yaw) {
  const { wide, deep, high = 1, heading = 0 } = SHAPES[m.id];
  const turn = ((heading - (m.spin || 0)) * Math.PI) / 180 - yaw;
  const [c, s] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  return { across: wide * c + deep * s, near: wide * s + deep * c, high };
}

/* a request can hang for ever on a weak signal */
const STALL_MS = 60000;
/* by id, once its town's file has come; those that stand over the whole forest have theirs in SHAPES */
const faces = new Map();

async function townFaces(url) {
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), STALL_MS);
  try {
    const answer = await fetch(url, { signal: stop.signal });
    if (!answer.ok) throw new Error(`A town's shapes for the 3D map did not load: ${url}`);
    for (const [id, own] of Object.entries(await answer.json())) faces.set(id, own);
  } finally {
    clearTimeout(late);
  }
}

/* What a picture waits for besides itself (pictures.js): for a sheet, its building's faces. One file at a time for a town, and one
   that does not come is asked for again with the next sheet */
export function shapeFaces(base) {
  const towns = new Map([...MARKS, ...LOCALS].map((m) => [m.id, m.t]));
  const asked = new Map();
  return (picture) => {
    const id = picture.startsWith('shaped/') && picture.slice('shaped/'.length);
    if (!id || SHAPES[id]?.faces || faces.has(id)) return undefined;
    const town = towns.get(id);
    if (!asked.has(town)) asked.set(town, townFaces(`${base}shapes/${town}.json`).finally(() => asked.delete(town)));
    return asked.get(town).then(() => {
      if (!faces.has(id)) throw new Error(`No faces for ${id}`);
    });
  };
}

/* the faces of a painted one, each corner with its place, its place on the sheet and how much light it takes */
function sheeted(geo, faces, gatehouse = false) {
  const at = [], uv = [], tone = [], wing = [];
  for (const face of faces) {
    const [shade, ...corners] = gatehouse ? brickRoof(face) : face;
    const range = gatehouse && !gatehouseFace(face);
    for (let i = 1; i + 1 < corners.length / 5; i++) {
      for (const k of [0, i, i + 1]) {
        const [x, y, z, u, v] = corners.slice(k * 5, k * 5 + 5);
        at.push(x, y, z);
        uv.push(u, v);
        tone.push(shade);
        if (gatehouse) wing.push(range ? 1 : 0);
      }
    }
  }
  geo.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute('tone', new T.Float32BufferAttribute(tone, 1));
  return wing;
}
/* a fountain's, each corner with its place and its colour, the light already in it (fountains.js) */
function coloured(geo, { at, colour }) {
  geo.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  geo.setAttribute('paint', new T.Float32BufferAttribute(colour, 3));
}
/* its sheet's colour, clear where nothing is painted; or the fountain's own. The foot of each is in shade, and both go to night as the land does */
/* `front`: how much of the way before all else it is drawn, as the homepage's landmark is that is told of (story.js) */
const PAINT = {
  vertex: `attribute float tone;uniform float front;varying vec2 vUv;varying float shade,hh;
      void main(){vUv=uv;shade=tone;hh=position.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      gl_Position.z=mix(gl_Position.z,gl_Position.z*.02-gl_Position.w*.98,front);}`,
  head: `uniform sampler2D map;uniform float dim,night;varying vec2 vUv;varying float shade,hh;vec4 c;`,
  colour: `c=texture2D(map,vUv);float a=clamp((c.a-.42)/max(fwidth(c.a),.0001)+.5,0.,1.);if(a<.02)discard;
      vec3 k=c.rgb*shade*1.02;`,
};
const MODEL = {
  vertex: `attribute vec3 paint;varying vec3 tint;varying float hh;
      void main(){tint=paint;hh=position.y;vec4 v=modelViewMatrix*vec4(position,1.);
      /* nearer along the line of sight, so it is where it was on the screen and before what stands close to it (fountains.js) */
      v.xyz*=1.-${AHEAD.toFixed(2)}/max(length(v.xyz),${(2 * AHEAD).toFixed(2)});gl_Position=projectionMatrix*v;}`,
  head: `uniform float dim,night;varying vec3 tint;varying float hh;vec4 c;`,
  /* the colours are written as they are seen: taken to linear light, as a sheet's are when it is sampled */
  colour: `float a=1.;vec3 k=pow(tint,vec3(2.2))*1.02;c=vec4(k,a);`,
};

function shapeUp(geo, m) {
  if (m.fountain) coloured(geo, modelled(m.model));
  else {
    const gatehouse = m.id === GATEHOUSE;
    const wing = sheeted(geo, SHAPES[m.id].faces || faces.get(m.id), gatehouse);
    if (gatehouse) geo.userData.wing = wing;
  }
  /* the middle of the whole of it, wings and all, stands on its spot, which is what the eye takes it to be on */
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox;
  geo.translate(-(min.x + max.x) / 2, 0, -(min.z + max.z) / 2);
  geo.computeBoundingSphere();
  if (geo.userData.wing) {
    const base = new Float32Array(geo.attributes.position.array);
    const gate = new T.Box3();
    for (let i = 0; i < base.length; i += 3) if (!geo.userData.wing[i / 3]) gate.expandByPoint(new T.Vector3(base[i], base[i + 1], base[i + 2]));
    const centre = gate.getCenter(new T.Vector3());
    Object.assign(geo.userData, { base, centre: [centre.x, centre.z], detail: 1 });
  }
}

export function solid(m, { art, night }) {
  const shape = SHAPES[m.id];
  const how = m.fountain ? MODEL : PAINT;
  /* its faces are put in it once it is first to be seen (`pose`), by when they are here */
  const geo = new T.BufferGeometry();
  const u = m.mesh.material.uniforms;
  const mat = new T.ShaderMaterial({
    uniforms: { dim: u.dim, night, ...(!m.fountain && { front: { value: 0 }, map: { value: art.texture(shapeSheet(m)) } }) },
    /* a fountain's solids are closed, and the line round each is its inside */
    side: m.fountain ? T.FrontSide : T.DoubleSide,
    alphaToCoverage: true,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.ZeroFactor,
    blendSrcAlpha: T.OneFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: how.vertex,
    fragmentShader: `${how.head}
      float glass(){return 0.;}
      void main(){${how.colour}k*=mix(.72,1.06,smoothstep(0.,.45,hh));k=mix(k,k*vec3(.62,.72,.74),dim);k=${DUSK};gl_FragColor=vec4(k,a);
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
export function pose(m, on, ppu = Infinity, anchored = 0, deck = 0) {
  const { mesh, shape, heading, off } = m.solid;
  if (on && !mesh.geometry.attributes.position) shapeUp(mesh.geometry, m);
  if (m.solid.on !== on) {
    m.solid.on = mesh.visible = on;
    m.solid.put = null;
    if (m.bushes) m.bushes.userData.put = null;
    /* a fountain has no painting to go back to */
    m.mesh.material.visible = !on && !m.fountain;
    if (m.bushes && !on) {
      m.bushes.geometry.attributes.off.array.set(off);
      m.bushes.geometry.attributes.off.needsUpdate = true;
    }
  }
  if (!on) return false;
  // Opt-in exterior landmarks stand on a modest context plinth on the
  // unraised ground, never a detached floating building. No road or terrain
  // beyond the surveyed site is fabricated. It follows the shaped footprint.
  if (m.exteriorSite && !m.solid.exteriorFloor) {
    const floor = new T.Mesh(
      new T.BoxGeometry(shape.wide + 0.06, 0.025, shape.deep + 0.06),
      new T.MeshBasicMaterial({ color: 0x929575 })
    );
    floor.position.y = -0.012;
    mesh.add(floor);
    m.solid.exteriorFloor = floor;
  }
  if (m.solid.exteriorFloor) m.solid.exteriorFloor.visible = !!m.exteriorSite;
  const u = m.mesh.material.uniforms;
  const size = Math.max(u.pop.value, 0) * m.H * (shape.size ?? SHAPE_SIZE);
  const give = u.give.value;
  const geo = mesh.geometry;
  const gate = geo.userData;
  let x = m.q[0], z = m.q[1];
  if (gate.base) {
    const detail = landmarkDetail(m.id, ppu);
    if (gate.detail !== detail) {
      rangePosition(gate.base, gate.wing, gate.centre, detail, geo.attributes.position.array);
      geo.attributes.position.needsUpdate = true;
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      gate.detail = detail;
    }
    // On the raised town the full model is road-anchored: leave the gate
    // on that frontage. In the forest overview centre the visible gate
    // on the landmark's existing spot rather than its absent quadrangle.
    const [dx, dz] = turned(heading, gate.centre[0], gate.centre[1]);
    const shift = (1 - detail) * (1 - anchored) * size * (1 - give);
    x -= dx * shift; z -= dz * shift;
  }
  mesh.position.set(x, deck - 0.004, z);
  m.solid.deck = deck;
  mesh.rotation.y = heading;
  mesh.scale.set(size * (1 - give), size * (1 + give) * towerHeight(m, ppu), size * (1 - give));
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
  const { mesh, exteriorFloor } = m.solid;
  if (exteriorFloor) {
    exteriorFloor.geometry.dispose();
    exteriorFloor.material.dispose();
  }
  m.mesh.remove(mesh);
  mesh.geometry.dispose();
  mesh.material.dispose();
  m.solid = null;
}

/* the corners of the box it takes, [x, y, z] on its town's land, for taps */
export function shapeBox(m) {
  const { mesh, shape, heading } = m.solid;
  const [wide, high] = [mesh.scale.x, mesh.scale.y];
  const deck=m.solid.deck || 0;
  if (mesh.geometry.userData.base) {
    const { min, max } = mesh.geometry.boundingBox;
    return [min.x, max.x].flatMap((a) => [min.z, max.z].flatMap((b) => {
      const [x, z] = turned(heading, a * wide, b * mesh.scale.z);
      return [[mesh.position.x + x, deck, mesh.position.z + z], [mesh.position.x + x, deck + max.y * high * 0.85, mesh.position.z + z]];
    }));
  }
  return [-0.5, 0.5].flatMap((i) => [-0.5, 0.5].flatMap((k) => {
    const [x, z] = turned(heading, i * shape.wide * wide, k * shape.deep * wide);
    return [[m.q[0] + x, deck, m.q[1] + z], [m.q[0] + x, deck + shape.high * high * 0.85, m.q[1] + z]];
  }));
}

/* how long its shadow is, and along what: the front wall's way (scenery.js) */
export const shadow = (m) => {
  const { mesh, shape, heading } = m.solid;
  const bounds = mesh.geometry.userData.base && mesh.geometry.boundingBox;
  const wide = bounds ? bounds.max.x - bounds.min.x : shape.wide;
  return { wide: wide * mesh.scale.x * 1.2, along: [Math.cos(heading), -Math.sin(heading)] };
};
