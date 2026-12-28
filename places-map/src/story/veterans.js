/* The veteran trees that the page introduces, on a walk round them: where the camera is on that, the trees themselves, each of its own kind and
   where the register has it, and the tag that comes up on the trunk of the one that is told of. `host.veterans` has them: [{ at: [lon, lat], tag, kind }] */
import * as T from 'three';
import { KINDS, TREE_CELLS } from '../constants.js';
import { cutouts } from '../cutouts.js';
import { cheer } from './cheer.js';
import { lerp, smooth, xy } from '../util.js';

/* how tall each is drawn against the usual height of the trees round it: a little more than those, so that it is one of them and still found at once */
export const OVER = 1.3;
/* From near they are as tall as that, and from further off never less than this on the screen, in pixels, [phone, wider], while the reader is with them, so that all of
   the walk is seen with its trees */
const LEAST = [54, 76];
/* half way between two that the camera rests at it is so much further off, for each time that its distance goes into the way */
const RISES = 0.7;
/* but no more than so many times further again, where it is very near to them, as on a phone on its side */
const HIGHEST = 1.6;
/* and it goes round over the middle of so much of the way before the line's head and behind it, in map units, and not into each of its bends */
const EVENS = 3;
const LOOKS = 24;

/* The walk round them. `way`: its line, [x, y, how far along], or null until the page has that, when it goes from one tree to the next. `places`: the trees, and `along`: how far round each is, as a
   share of all of it as the page has it. Where the camera and the head of the line are, `k` of the way round, with `rests` the shares at which the camera stands at a tree, and `dist` how
   far off it is there: { at, rise, head } */
export function circuit(way, places, along) {
  let sum = 0;
  const line = way || [...places, places[0]].map((p, i, all) => [...p, (sum += i ? Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) : 0)]);
  const long = line.at(-1)[2];
  let from = 0;
  const ends = way ? places.map(([x, y]) => (from = line.filter((p) => p[2] >= from).reduce((a, b) => (Math.hypot(b[0] - x, b[1] - y) < Math.hypot(a[0] - x, a[1] - y) ? b : a))[2])) : line.slice(0, -1).map((p) => p[2]);
  const marks = [[0, 0], ...places.map((_, i) => [along?.[i] ?? ends[i] / long, ends[i]]), [1, long]];
  /* how far along the line that is: at each tree exactly there */
  const reach = (k) => {
    const n = Math.min(marks.findLastIndex(([share]) => k >= share), marks.length - 2);
    const [[a, u], [b, v]] = [marks[n], marks[n + 1]];
    return b > a ? lerp(u, v, (k - a) / (b - a)) : u;
  };
  /* the trees do not stand on the line itself, and at one that the camera rests at that is in the middle */
  const aside = (d) => {
    const n = ends.findIndex((end) => Math.abs(end - d) < 1e-6);
    const [x, y] = spot(d);
    return n < 0 ? [0, 0] : [places[n][0] - x, places[n][1] - y];
  };
  const spot = (d) => {
    const n = Math.min(Math.max(1, line.findIndex((p) => p[2] >= d)), line.length - 1);
    const [a, b] = [line[n - 1], line[n]];
    const t = b[2] > a[2] ? (d - a[2]) / (b[2] - a[2]) : 0;
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
  };
  return {
    line,
    at(k, rests, dist) {
      const head = reach(Math.min(1, Math.max(0, k)));
      const halts = [0, ...rests.map(reach), long];
      const n = Math.min(halts.findLastIndex((d) => head >= d), halts.length - 2);
      const [a, b] = [halts[n], halts[n + 1]];
      /* none of it at a halt, and evenly more on from there */
      const [back, on] = [head - a, b - head];
      const wide = Math.min(back, on) > 0 ? EVENS * (1 - Math.exp(-(back * on) / Math.hypot(back, on) / EVENS)) : 0;
      const [x, y] = Array.from({ length: LOOKS + 1 }, (_, i) => (2 * i) / LOOKS - 1).reduce(([a, b], off) => {
        const [p, q] = spot(head + wide * off);
        /* the nearer to the head the more it counts */
        const share = (1 - Math.abs(off)) / (LOOKS / 2);
        return [a + p * share, b + q * share];
      }, [0, 0]);
      const u = b > a ? (head - a) / (b - a) : 0;
      const [p, q] = [aside(a), aside(b)];
      const by = smooth(0, 1, u);
      return { at: [x + lerp(p[0], q[0], by), y + lerp(p[1], q[1], by)], head, rise: 1 + Math.sin(Math.PI * u) ** 2 * Math.min(HIGHEST, RISES * (b - a) / dist) };
    },
  };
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
    /* `round(town)`: how tall most of its trees are now, `far(town)`: how much of them is as from far off, where the woods are darker at night (WOODS, cutouts.js), `on`: the one that is told of, and `share`: how much of the way in the camera is to them, `halted`: the ring round its tag beats no further. True while a tag comes or goes */
    step(dt, round, far, on, share, there, halted) {
      if (!trees.length) return false;
      if (!halted) now += dt;
      let busy = false;
      ring.visible = false;
      const e = cam.matrixWorld.elements;
      for (const t of trees) {
        const pixel = (2 * Math.hypot(e[12] - t.x, e[13], e[14] - t.y) * Math.tan((cam.fov * Math.PI) / 360)) / size().h;
        const usual = OVER * round(t.town);
        const H = lerp(usual, Math.max(usual, LEAST[phone() ? 0 : 1] * pixel), share) * there;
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
    /* and tree `i` of them, whether its tag is up or not */
    one: (i) => trees.find((t) => t.i === i) || null,
    objects: () => [...trees.flatMap((t) => [t.mesh, t.label]), ring].filter(Boolean),
  };
}
