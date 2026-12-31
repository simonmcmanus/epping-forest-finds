/* The names of walks that are not drawn, each on a sign with the walk's badge over the place that it sets out from, while the page tells of them with all of their ground in view (story.js) */
import * as T from 'three';
import { SIGNS, signs } from './signs.js';
import { over } from './walk-lines.js';
import { smooth, xy } from '../util.js';

/* in seconds: a name comes up, and goes */
const POP = 0.3;
const GOING = 0.25;
/* its height over the ground, a sign's own pixels in its height, and how many pixels are left between two of them */
const HIGH = 0.03;
const FINE = 108;
const GAP = 6;

export function walkNames({ scene, night, cam, size, phone, badges }) {
  /* { text, at, badge, sign, age, on, box } */
  let all = [];
  /* those that are up, the one that is told of last, and the edges that they keep between */
  let up = [];
  let room = null;
  let wait = 0;
  let dusk = 0;
  let dead = false;
  const spot = new T.Vector3();
  function paint(it) {
    it.sign?.drop();
    it.sign = null;
    const mine = (it.asked = {});
    signs([{ x: it.at[0], y: it.at[1], text: it.text, ...it.badge }], () => scene, HIGH, dusk, POP).then((sign) => {
      if (it.asked === mine && !dead) it.sign = sign;
      else sign.drop();
    }, () => {
      if (it.asked === mine) it.asked = null;
    });
  }
  return {
    /* the page's walks, once: one that is not drawn has { name, at: [lon, lat], cell: which of the `badges` is its own } */
    take(list) {
      all = list.map(({ name, at, cell }) => (at ? { text: name, at: xy(...at), badge: { icon: badges, cell }, sign: null, asked: null, age: 0, on: 0, box: null } : null));
    },
    /* the walks `names`, by their places in that list, have theirs up after `from` seconds */
    call(names = [], { from = 0, room: edges = null } = {}) {
      up = names.map((n) => all[n]).filter(Boolean);
      room = edges;
      wait = from;
    },
    /* True while something of it is on its way. `still`: nothing moves, and all that is to be there is */
    step(dt, there, still) {
      const t = still ? 99 : dt;
      wait -= t;
      if (night.value > 0.5 !== !!dusk) {
        dusk = 1 - dusk;
        for (const it of all) if (it?.asked) paint(it);
      }
      const { w, h } = size();
      const px = (2 * Math.tan((cam.fov * Math.PI) / 360)) / h;
      const tall = SIGNS[phone() ? 0 : 1] / FINE;
      const [left, right] = room || [0, w];
      let moves = up.length > 0 && wait > 0;
      const put = [];
      /* the one that is told of comes first, and one that would lie on another is left out: its card has the name */
      for (const it of [...all].sort((a, b) => up.indexOf(b) - up.indexOf(a))) {
        if (!it) continue;
        const wanted = up.includes(it) && (wait <= 0 || it.on > 0) && there > 0;
        if (wanted && !it.asked) paint(it);
        const was = [it.age, it.on];
        let free = !!it.sign;
        if (it.sign && (wanted || it.on > 0)) {
          const [x, y] = [((spot.set(it.at[0], HIGH, it.at[1]).project(cam).x + 1) / 2) * w, ((1 - spot.y) / 2) * h];
          const stand = (like) => it.sign.over(HIGH, tall, [x - left, right - x], 0, like)?.map((v, i) => v + (i % 2 ? y : x)) || null;
          it.sign.step(it.age, 1, px * tall);
          const fits = (box) => !box || put.every((o) => !over(box, o, GAP));
          const like = [it.like ?? 0.5, 0.5, 0, 1].find((side) => fits(stand(side)));
          free = like !== undefined;
          if (free) it.like = like;
          it.box = stand(it.like ?? 0.5);
          if (free && wanted && it.box) put.push(it.box);
        }
        const goes = wanted && free;
        it.on = Math.min(1, Math.max(0, it.on + (goes ? 1 : -1) * (t / GOING)));
        it.age = goes ? it.age + t : it.on > 0 ? it.age : 0;
        if (!it.on) it.box = null;
        if (it.sign) {
          it.sign.step(it.age, goes || it.on > 0 ? 1 : 0, px * tall);
          for (const o of it.sign.objects()) {
            o.renderOrder = 70 + (o.renderOrder % 1);
            o.material.opacity = smooth(0, 1, it.on) * there;
          }
        }
        moves ||= was[1] !== it.on || (goes && was[0] < POP + 0.1) || (wanted && !it.sign && !!it.asked);
      }
      return moves;
    },
    /* those that are up, and where the sign of each is on the screen */
    get names() {
      return all.flatMap((it) => (it?.box ? { name: it.text, box: it.box } : []));
    },
    objects: () => all.flatMap((it) => it?.sign?.objects() || []),
    dispose() {
      dead = true;
      for (const it of all) it?.sign?.drop();
      all = up = [];
    },
  };
}
