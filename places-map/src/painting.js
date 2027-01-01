/* The painting of all the land as it is seen from far off: the ground, every house, large building and small tree that is drawn
   live from nearer, by the same hands and at the same size. It is made in a browser on a computer, once
   (scripts/render-places-map-ground.js), and lies on the land as one picture: none of this is in the bundle. */
import * as T from 'three';
import { GH, GW, PAD, YAW } from './constants.js';
import { details } from './detail.js';
import { brushes, ground } from './ground.js';
import { pictures } from './pictures.js';
import { lights, nowhere } from './scenery.js';
import { PAINTED, wide } from './stature.js';
import { cnv, distLine, trace } from './util.js';
import { buildWorld } from './world.js';

/* What stands on the ground is slid down the way the resting camera looks until it is on it: on the screen, seen from there, it is
   then just where it would be if it stood. West, north, east and south of `area` are the edges of the picture, and what is nearer
   to the camera hides what is behind it */
function seenFrom(cam, pitch, [a, b, c, d]) {
  const way = new T.Vector3(-Math.sin(YAW) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(YAW) * Math.cos(pitch));
  const [kx, kz] = [way.x / way.y, way.z / way.y];
  const [w, h] = [2 / (c - a), 2 / (d - b)];
  cam.rotation.set(-pitch, YAW, 0, 'YXZ');
  cam.position.set(0, 300, 0);
  cam.updateMatrixWorld();
  cam.projectionMatrix
    .set(w, -kx * w, 0, -(a + c) / (c - a), 0, kz * h, -h, (b + d) / (d - b), way.x / 200, way.y / 200, way.z / 200, 0, 0, 0, 0, 1)
    .multiply(cam.matrixWorld);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  return [kx, kz];
}

/* `index`: which of PAINTED. The answer is a canvas with all of PAD on it */
export async function painting({ index, base, tile = 660, over = 2 }) {
  const like = PAINTED[index];
  const { scale, pitch, roads } = like;
  const W = buildWorld();
  const turn = async () => {};
  turn.along = turn;
  const canvas = cnv(tile * over, tile * over);
  const R = new T.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
  R.setPixelRatio(1);
  R.setSize(tile * over, tile * over, false);
  const scene = new T.Scene();
  /* The land has its light, by day and by night, where the picture is laid on it. So here the ground is lit by nothing, and the rest
     by its own light against the ground's */
  lights(scene, false);
  const lamps = scene.children.filter((o) => o.isLight);
  const [sky, sun] = [lamps.find((o) => o.isHemisphereLight), lamps.find((o) => o.isDirectionalLight)];
  sun.castShadow = false;
  const down = sun.position.clone().sub(sun.target.position).normalize().y;
  const E = ['r', 'g', 'b'].map((k) => (sky.color[k] * sky.intensity + sun.color[k] * sun.intensity * down) / Math.PI);
  for (const c of [sky.color, sky.groundColor, sun.color]) c.setRGB(c.r / E[0], c.g / E[1], c.b / E[2]);

  const groups = W.towns.map(() => new T.Group());
  scene.add(...groups);
  const art = pictures({ R, base, aniso: 8, turn });
  const none = { value: 0 };
  const close = details({ art, groups, routes: W.routes.filter((r) => r.trains), base, night: none, dusk: none, turn, wet: W.inWater });
  await art.load(['trees']);
  for (const t of W.towns) {
    t.grazed = { map: { value: nowhere }, box: { value: new T.Vector4() }, near: none };
    t.uniforms = [{ time: none, kick: { value: 99 }, amp: none, from: { value: new T.Vector2() }, dim: none }];
    if (!(await close.load(t))) throw new Error(`No file for ${t.slug}`);
  }
  const cam = new T.Camera();
  const [kx, kz] = seenFrom(cam, pitch, PAD);
  let [houses, trees] = [0, 0];
  for (const t of W.towns) {
    /* no tree whose top would come over the edge of its town's land, where it would be cut off */
    t.keeps = (x, y, high) => {
      const [w, up] = [high * 0.36, high * 0.96];
      return [[-w, up * 0.6], [w, up * 0.6], [0, up], [-w * 0.7, up * 0.9], [w * 0.7, up * 0.9]].every(([a, b]) => W.townOf([x + a - b * kx, y - b * kz]) === t);
    };
    /* nor a large building that would stand on a main road, which is wider here than it is */
    const main = t.plan.ways.filter((v) => v.kind < 4);
    const on = (o, v) => o.box[0] < v.box[2] + 1 && o.box[2] > v.box[0] - 1 && o.box[1] < v.box[3] + 1 && o.box[3] > v.box[1] - 1 && o.p.some(([x, y]) => distLine(x, y, v.p) < wide(v.kind, roads) / 2);
    t.plan.shapes = t.plan.shapes.filter((o) => !main.some((v) => on(o, v)));
    await close.build(t, turn);
    close.show(t, { there: 1, ppu: roads, dpr: 1, lean: 0.55, tall: 1, breeze: false, clump: 1, slim: like.rails, like });
    for (const o of Object.values(t.fine)) if (o.isObject3D) o.frustumCulled = false;
    /* a file that small keeps the colour of a roof only half as finely as its shape, so the street and the garden beside it take some of it
       away. It is given that much more here */
    const roof = t.fine.homes.material;
    const usual = roof.onBeforeCompile;
    roof.onBeforeCompile = (s) => {
      usual(s);
      s.fragmentShader = s.fragmentShader.replace('diffuseColor.rgb*=tint;', 'diffuseColor.rgb*=tint;if(roofed>.2)diffuseColor.rgb=max(vec3(0.),mix(vec3(dot(diffuseColor.rgb,vec3(.3,.59,.11))),diffuseColor.rgb,1.6));');
    };
    const { material: m, geometry: g } = t.fine.trees;
    m.fragmentShader = m.fragmentShader.replace('gl_FragColor=vec4(k,c.a);', `gl_FragColor=vec4(k/vec3(${E.map((v) => v.toFixed(5)).join()}),c.a);`);
    const [at, gap] = [g.attributes.at, g.attributes.gap];
    const high = m.uniforms.bulk.value;
    /* those that stand live and larger than life are painted as the rest are */
    for (let i = 0; i < gap.count; i++) gap.setY(i, 0);
    for (let i = 0; i < gap.count; i++) if (gap.getX(i) < 0 ? -gap.getX(i) >= m.uniforms.rowed.value.x : gap.getX(i) >= m.uniforms.apart.value) t.keeps(at.getX(i), at.getZ(i), (gap.getX(i) < 0 ? m.uniforms.rowed.value.y : high) * at.getW(i)) ? trees++ : gap.setX(i, 0);
    houses += t.drawn.houses;
  }

  const [width, height] = [Math.round(GW * scale), Math.round(GH * scale)];
  const all = cnv(width, height);
  const g = all.getContext('2d');
  g.imageSmoothingQuality = 'high';
  const brush = await brushes(W, turn);
  const under = new T.MeshBasicMaterial({ depthTest: false, depthWrite: false });
  const sheet = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), under);
  sheet.renderOrder = -9;
  sheet.frustumCulled = false;
  scene.add(sheet);
  for (let y = 0; y < height; y += tile)
    for (let x = 0; x < width; x += tile) {
      const area = [PAD[0] + (x / width) * GW, PAD[1] + (y / height) * GH, PAD[0] + ((x + tile) / width) * GW, PAD[1] + ((y + tile) / height) * GH];
      if (!W.towns.some((t) => t.box[2] > area[0] && t.box[0] < area[2] && t.box[3] > area[1] && t.box[1] < area[3])) continue;
      const floor = cnv(tile * over, tile * over);
      const f = floor.getContext('2d');
      await ground(W, { area, scale: (tile * over) / (area[2] - area[0]), brush, turn, ppu: roads, apart: like, slim: 0, deepest: tile * over }, (c, top) => f.drawImage(c, 0, top));
      const map = new T.CanvasTexture(floor);
      map.colorSpace = T.SRGBColorSpace;
      under.map = map;
      under.needsUpdate = true;
      sheet.scale.set(area[2] - area[0], 1, area[3] - area[1]);
      sheet.position.set((area[0] + area[2]) / 2, 0, (area[1] + area[3]) / 2);
      seenFrom(cam, pitch, area);
      R.render(scene, cam);
      g.drawImage(canvas, x, y, tile, tile);
      map.dispose();
      floor.width = floor.height = 0;
    }
  /* one flat green where there is no land, which weighs nothing */
  const s = [width / GW, height / GH];
  g.setTransform(s[0], 0, 0, s[1], -PAD[0] * s[0], -PAD[1] * s[1]);
  g.globalCompositeOperation = 'destination-in';
  g.lineWidth = 1.6;
  g.lineJoin = 'round';
  g.beginPath();
  for (const t of W.towns) trace(g, t.poly);
  const land = cnv(width, height);
  const l = land.getContext('2d');
  l.setTransform(s[0], 0, 0, s[1], -PAD[0] * s[0], -PAD[1] * s[1]);
  l.lineWidth = 1.6;
  l.lineJoin = 'round';
  for (const t of W.towns) {
    l.beginPath();
    trace(l, t.poly);
    l.fill();
    l.stroke();
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(land, 0, 0);
  g.globalCompositeOperation = 'destination-over';
  g.fillStyle = '#b4c777';
  g.fillRect(0, 0, width, height);
  g.globalCompositeOperation = 'source-over';
  R.dispose();
  return { canvas: all, houses, trees };
}
