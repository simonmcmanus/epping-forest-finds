/* A picture of one building's 3D shape by itself, with nothing round it, for a card that tells of it. The map's own shape, sheet and light (shaped.js), drawn on a computer
   (scripts/render-places-map-stills.js): neither the app nor the homepage has this file. */
import * as T from 'three';
import SHAPES from 'places-map:shapes';
import { pose, shapeFaces, solid } from './shaped.js';

/* Its front is to us, a little turned so that it has depth, and we look down on it as the map does close to */
const ASIDE = 0.5;
const PITCH = 0.28;
const FOV = 24;
/* drawn so many times as large as it is wanted, for its edges */
const FINER = 4;

export const shapes = Object.keys(SHAPES);

/* `id`: whose, `high`: how many pixels high, `base`: where the app's pictures are. Gives { url, width, height }, cut to what is painted */
export async function portrait(id, { high, base, quality }) {
  const sheet = new Image();
  sheet.src = `${base}shaped/${id}.webp`;
  await Promise.all([sheet.decode(), shapeFaces(base)(`shaped/${id}`)]);
  const texture = Object.assign(new T.Texture(sheet), { flipY: false, colorSpace: T.SRGBColorSpace, anisotropy: 8, needsUpdate: true });
  const side = high * FINER;
  const R = new T.WebGLRenderer({ alpha: true, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
  R.setSize(side, side, false);
  R.setClearColor(0, 0);
  const m = { id, H: 1, q: [0, 0], mesh: new T.Mesh(new T.BufferGeometry(), new T.ShaderMaterial({ uniforms: { dim: { value: 0 }, pop: { value: 1 }, give: { value: 0 } } })) };
  solid(m, { art: { texture: () => texture }, night: { value: 0 } });
  pose(m, true);
  const scene = new T.Scene();
  m.mesh.material.visible = false;
  scene.add(m.mesh);
  scene.updateMatrixWorld(true);
  const { center, radius } = new T.Box3().setFromObject(m.solid.mesh).getBoundingSphere(new T.Sphere());
  const cam = new T.PerspectiveCamera(FOV, 1, 0.01, 100);
  const far = (radius * 1.05) / Math.sin((FOV * Math.PI) / 360);
  const yaw = m.solid.heading + ASIDE;
  cam.position.set(center.x + Math.sin(yaw) * Math.cos(PITCH) * far, center.y + Math.sin(PITCH) * far, center.z + Math.cos(yaw) * Math.cos(PITCH) * far);
  cam.lookAt(center);
  R.render(scene, cam);
  const all = Object.assign(document.createElement('canvas'), { width: side, height: side });
  const g = all.getContext('2d', { willReadFrequently: true });
  g.drawImage(R.domElement, 0, 0);
  const { data } = g.getImageData(0, 0, side, side);
  let [l, t, r, b] = [side, side, 0, 0];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) if (data[(y * side + x) * 4 + 3] > 40) [l, t, r, b] = [Math.min(l, x), Math.min(t, y), Math.max(r, x + 1), Math.max(b, y + 1)];
  const k = high / (b - t);
  const small = Object.assign(document.createElement('canvas'), { width: Math.round((r - l) * k), height: high });
  const s = small.getContext('2d');
  s.imageSmoothingQuality = 'high';
  s.drawImage(all, l, t, r - l, b - t, 0, 0, small.width, high);
  R.dispose();
  return { url: small.toDataURL('image/webp', quality), width: small.width, height: high };
}
