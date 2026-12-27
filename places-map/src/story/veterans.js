/* The veteran trees that the page introduces, one after another: where the camera is among them, the trees themselves, each of its own kind and
   where the register has it, and the tag that comes up on the trunk of the one that is told of. `host.veterans` has them: [{ at: [lon, lat], tag, kind }] */
import * as T from 'three';
import { KINDS, TREE_CELLS } from '../constants.js';
import { cutouts } from '../cutouts.js';
import { cheer } from './cheer.js';
import { lerp, smooth, xy } from '../util.js';

/* how tall each is drawn against the usual height of the trees round it: a little more than those, so that it is one of them and still found at once */
export const OVER = 1.3;
/* between two that are far apart the camera is so much further off half way, for each time that its distance goes into the way */
const RISES = 0.7;
/* gentle at both ends, and even between them */
const glide = (u) => u * u * u * (u * (6 * u - 15) + 10);

/* `k` of the way through the stop: the place on the land that the camera is at, and how much further off it is than where it rests. `rests`: from when to when it stands at each */
export function among(places, rests, dist, k) {
  const n = Math.max(0, rests.findLastIndex(([from]) => k >= from));
  const [a, b] = [places[n], places[n + 1]];
  if (!b || k <= rests[n][1]) return { at: a, rise: 1 };
  const u = (k - rests[n][1]) / (rests[n + 1][0] - rests[n][1]);
  const e = glide(u);
  return { at: [lerp(a[0], b[0], e), lerp(a[1], b[1], e)], rise: 1 + Math.sin(Math.PI * u) ** 2 * RISES * Math.hypot(b[0] - a[0], b[1] - a[1]) / dist };
}
export const placesOf = (list = []) => list.map(({ at }) => xy(...at));

/* The tag's picture, `WIDE` by `HIGH`: a plate of the same tin as the tagged oak's, put up a little askew, with its number large enough to be read when it is small on the screen.
   With no number it is only the outline, which goes out from it in a ring */
const [WIDE, HIGH] = [384, 200];
const TIN = ['#c9d0cf', '#a9b1b0', '#59666a', '#3c484c'];
function plate(number) {
  const c = Object.assign(document.createElement('canvas'), { width: WIDE, height: HIGH });
  const g = c.getContext('2d');
  g.translate(WIDE / 2, HIGH / 2);
  g.rotate(-0.05);
  const [x, y] = [164, 60];
  g.beginPath();
  g.moveTo(-x, -y);
  /* cut along its head and foot in waves */
  for (const [from, to, side] of [[-x, x, -y], [x, -x, y]]) {
    if (from > 0) g.lineTo(x, y);
    for (let i = 1; i <= 24; i++) g.lineTo(lerp(from, to, i / 24), side + Math.sin((i / 24) * Math.PI * 8) * 7);
  }
  g.closePath();
  g.lineJoin = 'round';
  if (number === undefined) {
    Object.assign(g, { strokeStyle: '#ffffff', lineWidth: 9 });
    g.stroke();
    return c;
  }
  Object.assign(g, { shadowColor: 'rgba(10,20,5,.6)', shadowBlur: 16, shadowOffsetY: 5 });
  const tin = g.createLinearGradient(0, -y, 0, y);
  tin.addColorStop(0, TIN[0]);
  tin.addColorStop(1, TIN[1]);
  g.fillStyle = tin;
  g.fill();
  g.shadowColor = 'transparent';
  Object.assign(g, { strokeStyle: TIN[2], lineWidth: 5 });
  g.stroke();
  g.fillStyle = TIN[2];
  for (const side of [-1, 1]) {
    g.beginPath();
    g.arc(side * (x - 18), 0, 8, 0, 7);
    g.fill();
  }
  Object.assign(g, { font: `800 ${number.length > 4 ? 82 : 96}px "Public Sans", system-ui, sans-serif`, textAlign: 'center', textBaseline: 'middle' });
  /* struck into the tin: light along its lower edge */
  g.fillStyle = '#eef2f1';
  g.fillText(number, 0, 8);
  g.fillStyle = TIN[3];
  g.fillText(number, 0, 5);
  return c;
}

/* the tag is this wide on the screen, [phone, wider], but no wider than this share of the tree's height, and is on the trunk, with its middle this share of that height up it */
const TAG = [50, 70];
const WIDEST = 0.5;
const HANGS = 0.17;

export function veterans({ W, groups, list = [], art, night, cam, size, phone, calm, changed }) {
  const places = placesOf(list);
  let trees = [];
  let ring = null;
  let now = 0;
  /* the way up a tag's trunk, kept from frame to frame */
  const along = new T.Vector3();
  /* a tag or its ring, `k` of `wide` and so much `there`, on the trunk of the tree at (x, y) that is `H` tall */
  const set = (s, { x, y }, H, wide, k, there) => {
    s.position.set(x, -0.017 * H, y).addScaledVector(along, HANGS * H);
    s.scale.set(wide * k, (wide * k * HIGH) / WIDE, 1);
    s.material.opacity = there;
    s.material.color.setScalar(1 - 0.3 * night.value);
  };
  const sprite = (number, order) => {
    const map = new T.CanvasTexture(plate(number));
    map.colorSpace = T.SRGBColorSpace;
    const s = new T.Sprite(new T.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
    s.renderOrder = order;
    s.visible = false;
    return s;
  };
  return {
    places,
    /* they are there from when the forest is, as all other trees are, and none comes up as the reader comes near */
    plant() {
      if (trees.length || !list.length) return;
      trees = list.flatMap(({ tag, kind }, i) => {
        const town = W.townOf(places[i]);
        if (!town) return [];
        const [x, y] = places[i];
        const mesh = cutouts(art.texture('trees'), [{ x, y, h: 1, w: 1, cell: TREE_CELLS[KINDS.indexOf(kind)] }], { night });
        mesh.renderOrder = 3;
        const label = sprite(tag, 59);
        Object.assign(label, { name: `tag ${tag}` });
        groups[town.i].add(mesh, label);
        return [{ i, x, y, town, mesh, label, on: 0, joy: cheer() }];
      });
      ring = sprite(undefined, 58);
      if (trees.length) groups[trees[0].town.i].add(ring);
      changed();
    },
    /* `round(town)`: how tall most of its trees are now, `far(town)`: how much of them is as from far off, where the woods are darker at night (WOODS, cutouts.js), `on`: the one that is told of, and `share`: how much of the way in the camera is to them. True while a tag comes or goes */
    step(dt, round, far, on, share, there) {
      if (!trees.length) return false;
      now += dt;
      let busy = false;
      ring.visible = false;
      const e = cam.matrixWorld.elements;
      for (const t of trees) {
        const H = OVER * round(t.town) * there;
        /* most of the time neither has changed since it was last sent to the graphics card */
        const shade = 1 - 0.24 * far(t.town) * night.value;
        if (t.H !== H || t.shade !== shade) {
          Object.assign(t, { H, shade });
          const { at, more } = t.mesh.geometry.attributes;
          at.setXYZW(0, t.x, -0.017 * H, t.y, H * 1.024);
          more.setXY(0, H * 0.771, shade);
          at.needsUpdate = more.needsUpdate = true;
          t.mesh.visible = H > 0;
        }
        busy = t.joy.step(dt, t.mesh, t.x, t.y, H, calm()) || busy;
        const goal = t.i === on && H > 0 ? share : 0;
        t.on = calm() ? goal : lerp(t.on, goal, 1 - Math.exp(-6 * dt));
        if (Math.abs(t.on - goal) < 0.01) t.on = goal;
        busy ||= t.on !== goal;
        t.label.visible = t.on > 0;
        if (!t.on) continue;
        const pixel = (2 * Math.hypot(e[12] - t.x, e[13], e[14] - t.y) * Math.tan((cam.fov * Math.PI) / 360)) / size().h;
        const wide = Math.min(TAG[phone() ? 0 : 1] * pixel, WIDEST * H);
        /* the painted tree leans back to face us, as the tagged oak does (story.js) */
        along.set(e[4] * 0.55, 0.45 + e[5] * 0.55, e[6] * 0.55).normalize();
        const f = (now / 1.7) % 1;
        const swell = calm() || f > 0.5 ? 0 : Math.sin(f * 2 * Math.PI) ** 2;
        set(t.label, t, H, wide, (0.7 + 0.3 * smooth(0, 1, t.on)) * (1 + 0.08 * swell), Math.min(1, t.on * 1.5) * t.joy.tag());
        if (t.i !== on || calm()) continue;
        ring.visible = true;
        set(ring, t, H, wide, 1 + f * 0.7, t.on * (1 - f) ** 1.5 * 0.9 * t.joy.tag());
      }
      return busy;
    },
    /* it has been checked */
    cheer(i) {
      if (!calm()) trees.find((t) => t.i === i)?.joy.start();
    },
    /* where the tag of the one that is told of is on the stage, for who asks what is on the screen */
    told: () => trees.find((t) => t.on > 0.5) || null,
    objects: () => [...trees.flatMap((t) => [t.mesh, t.label]), ring].filter(Boolean),
  };
}
