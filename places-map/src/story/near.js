/* What the app has on a raised town, for the page's stops: the 3D shapes of the main buildings, the stations' platforms, and a few of the other pubs, churches and stations with
   the fountains. All of it by rule, from the engine's own lists: how large a thing is on the screen where the camera comes to rest, how near the middle of what is clear, and that it
   hides nothing that the stop is about. A new shape, platform or fountain is there with nothing done for it here.
   A stop's pictures are fetched as the camera sets off for it or while the one before it is read, after what that needs itself. A thing comes, or turns from its painting into its shape,
   only while the camera flies or where it is off the screen or tiny. One that comes too late stays as it was for that stop.
   A landmark that a card tells of (`told`) is its shape wherever it is in view, as the card's own picture is. That is asked for before all else, and its painting is held back for it (`waits`) */
import * as T from 'three';
import WEIGHTS from 'places-map:weights';
import { ROUTES } from '../buses.js';
import { standsOverForest } from '../monuments.js';
import { BIG, sheet, sites } from '../platforms.js';
import { measured, shapeSheet } from '../shaped.js';
import { stationNear } from '../stature.js';
import { inPoly } from '../util.js';
import { LEANS, overAll } from './stops.js';

/* how tall a main building is on the screen, in pixels, to be worth its shape, what a pub or church is to be there at all, how long a platform is, and what nobody sees the change of: each [phone, wider].
   With all of the forest in view none is so large */
const LARGE = [26, 46];
const SEEN = [20, 34];
const LONG = [15, 30];
const TINY = [14, 20];
/* what the pubs, churches and stations of one stop may weigh, in bytes: [phone, wider], and no more of them than this */
const BUDGET = [150e3, 300e3];
const MOST = [5, 8];
/* one at the edge of what is clear counts for so much less than one in its middle */
const ASIDE = 0.7;
/* what another building may be hidden by one of these, and a thing that the stop is about */
const HIDES = 0.12;
/* the station that the train waits at may stand behind so much of one */
const BEHIND = 0.35;
const COVERS = 0.08;
/* a waiting train reaches so far along its line to either side of its place, and is so tall, in map units */
const TRAIN = 2.4;
/* the camera flies while it is this share of its distance from where it is to come to */
const FLIES = 0.06;
/* so many on their way at any time */
const AT_ONCE = 5;
/* a pub or church has no painting that it turns from: it may still come up so long after the page has moved, in ms, as for a reader who has jumped here */
const LATE = 2500;
/* the painting of a landmark that a card tells of is held back so long for its shape, in ms */
const PATIENCE = 4000;
/* the pictures of so many looks are kept, as the page goes back and forth between them */
const KEPT = 6;

/* what a look is, whatever goes on in it */
const MOVES = new Set(['lit', 'trace', 'found', 'known', 'picked', 'all', 'names']);
export const named = (o) => JSON.stringify(o, (key, v) => (MOVES.has(key) ? undefined : key === 'train' ? v.slice(0, 2) : v));
/* the name of the picture that it stands there with */
export const pictureOf = (m) => shapeSheet(m) || m.pic;
/* does it look at a town or a station from near, or at a walk that sets out there, with its train there? */
const place = (o) => !!o.train && !!(o.box || o.towns || o.found || o.walk >= 0);

export const overlap = ([l, t, r, b], [l2, t2, r2, b2]) => Math.max(0, Math.min(r, r2) - Math.max(l, l2)) * Math.max(0, Math.min(b, b2) - Math.max(t, t2));
const area = ([l, t, r, b]) => Math.max(1, (r - l) * (b - t));

/* `tall(m, ppu)`: how tall building `m` is drawn from where a map unit is so many pixels, `rests(o, insets)`: the views that a look rests at and goes through (stops.js), `ways()`: the
   lines on the ground, [[x, y]], that are drawn now, `framed()`: how many pixels a unit is with one town in view */
export function nearby({ W, art, aim, within, rests, size, phone, calm, cam, to, tall: standing, framed, ways, covers, changed, told = [], using = () => false, spare = () => true, weights = WEIGHTS }) {
  let eye = null;
  let stages = null;
  const V = new T.Vector4();
  const M = new T.Matrix4();
  const by = (sizes) => sizes[phone() ? 0 : 1];
  const tells = new Set(told);
  const unit = () => size().h / (2 * Math.tan((cam.fov * Math.PI) / 360));
  /* that view as it will be: `on(x, z)` is [x, y] there and how many pixels a map unit is at that distance, or null behind it */
  function lens(c) {
    const m = M.clone().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse.copy(c.matrixWorld).invert());
    const { w, h } = size();
    const px = unit();
    return (x, z, y = 0) => {
      V.set(x, y, z, 1).applyMatrix4(m);
      return V.w > 0.1 ? [((V.x / V.w + 1) / 2) * w, ((1 - V.y / V.w) / 2) * h, px / V.w] : null;
    };
  }
  /* the box on the screen of a building there, [left, top, right, foot], and how tall it is: `ppu` pixels to a unit in the middle of the view */
  function box(m, on, ppu) {
    const at = on(...m.p);
    if (!at) return null;
    /* a fountain is so small that its place is all that counts */
    const { wide, size: share } = m.fountain || !shapeSheet(m) ? { wide: m.fountain || !m.W ? 0.9 : m.W / m.H, size: 1 } : measured(m);
    const tall = standing(m, ppu) * (m.scale || 1) * share * at[2];
    const half = (tall * wide) / 2;
    return { tall, box: [at[0] - half, at[1] - tall, at[0] + half, at[1]] };
  }
  /* the part of the screen that shows the map: on a phone the card has the foot of it */
  const open = ({ left = 0, bottom = 0 } = {}) => [0, 0, size().w, size().h - (left ? 0 : bottom)];
  const middle = ({ left = 0, right = 0, top = 0, bottom = 0 } = {}) => [left, top, size().w - right, size().h - bottom];
  const veiled = (m, ppu) => m.k === 'station' && (!stationNear(false, ppu, framed() * (m.clearFrom || 0)) || !inPoly(...m.p, m.town.poly));

  /* a platform from near: it is not as long as its line is wide (platforms.js) */
  const long = (p) => p.alongScale ? p.half * 2 : p.shape.long * BIG;

  const plans = new Map();
  function plan(o, insets) {
    const { w, h } = size();
    const { left = 0, right = 0, top = 0, bottom = 0 } = insets || {};
    const key = [named(o), w, h, left, right, top, bottom, ways().length].join();
    if (plans.has(key)) return plans.get(key);
    if (plans.size > 60) plans.clear();
    eye ||= cam.clone();
    eye.fov = cam.fov;
    stages ||= sites(W);
    const found = within(insets, () => {
      const views = rests(o, insets).map(({ look, insets: own, ...v }) => within(own || insets, () => {
        aim(eye, v);
        return { look, on: lens(eye), ppu: unit() / v.dist, insets: own || insets, far: v.dist, star: v.star, raised: v.raised || [] };
      }));
      const large = new Map();
      const see = (thing, id, px, least = by(LARGE)) => px >= least && px > (large.get(id)?.px || 0) && large.set(id, { thing, id, px });
      for (const { look, on, ppu, insets: own, star, raised } of views) {
        if (overAll(look)) continue;
        const field = open(own);
        for (const m of W.marks) {
          const id = shapeSheet(m);
          const at = id && box(m, on, ppu);
          if (!at) continue;
          const tall = star?.m === m ? h : Math.max(at.tall, raised.find((v) => v.m === m)?.px || 0);
          if (overlap(at.box, field) > 0) see(m, id, tall, tells.has(m.id) ? 0 : by(LARGE));
        }
        // Measured platforms can be shorter than the usual picture, or clipped
        // by a town boundary. The station where this train waits is still what
        // this stop is about: fetch its visible platform even when short.
        const station = look.train && `station-${look.train[1].toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        for (const p of stages) {
          const at = on(...p.at);
          if (at && overlap([at[0] - 4, at[1] - 4, at[0] + 4, at[1] + 4], field) > 0) see(p, sheet(p.id), long(p) * at[2], p.id === station ? 0 : by(LONG));
        }
      }
      /* the pubs that a walk stops at are what its look is about, and come whenever their pictures do */
      const called = views.flatMap(({ look, raised }) => (place(look) ? [] : raised.flatMap(({ m }) => (m.local ? m : []))));
      const others = [...called, ...views.filter(({ look }) => place(look)).flatMap((v) => pick(v))];
      return { key, about: o, large: [...large.values()].sort((a, b) => b.px - a.px), others: [...new Set(others)], called: new Set(called.map(pictureOf)), views };
    });
    plans.set(key, found);
    return found;
  }

  /* what a stop is about, as points on the screen that no building of ours may cover: the waiting train, the streets that the real buses go by, and the ways that are drawn on the ground */
  function about({ look, on }) {
    const points = [];
    const put = (x, y, high = 0) => {
      for (const at of [on(x, y), high && on(x, y, high)]) if (at) points.push(at);
    };
    const r = W.routes.find((v) => v.n === look.train[0]);
    const s = W.stations.find((v) => v.n === look.train[1]);
    if (r && s) {
      const d = r.cum[r.p.reduce((b, q, i) => (Math.hypot(q[0] - s.p[0], q[1] - s.p[1]) < Math.hypot(r.p[b][0] - s.p[0], r.p[b][1] - s.p[1]) ? i : b), 0)];
      for (let k = -TRAIN; k <= TRAIN; k += 0.4) put(...W.where(r, d + k), 0.8);
    }
    return { train: points.splice(0), ways: (ways().flat().forEach(([x, y]) => put(x, y)), points.splice(0)), roads: (ROUTES.flatMap(({ pieces }) => pieces.flatMap(({ points: p }) => p)).forEach(([x, y]) => put(x, y)), points) };
  }
  const covers1 = ([l, t, r, b], points) => {
    const [dx, dy] = [(r - l) * COVERS, (b - t) * COVERS];
    return points.some(([x, y]) => x > l + dx && x < r - dx && y > t + dy && y < b);
  };
  /* The other buildings of a place's view: the station that the train waits at, and then the largest and nearest the middle of what is clear, for as long as their pictures' weight lasts */
  function pick({ look, on, ppu, insets, raised }) {
    const field = middle(insets);
    const [cx, cy] = [(field[0] + field[2]) / 2, (field[1] + field[3]) / 2];
    const shown = about({ look, on });
    const main = W.marks.map((m) => box(m, on, ppu)).filter((v) => v && v.tall >= by(SEEN));
    for (const { m, px } of raised) {
      const at = on(...m.p);
      if (at) main.push({ box: [at[0] - px * 0.45, at[1] - px, at[0] + px * 0.45, at[1]] });
    }
    const stop = W.stations.find((v) => v.n === look.train[1]);
    /* the station that the train waits at stands there though its line is drawn wide: it is beside that, clear of the train (`wider`, beside.js), and the walk that is drawn sets out from it */
    const list = W.locals.flatMap((m) => {
      if (!m.town || (!m.fountain && !(pictureOf(m) in weights))) return [];
      const at = box(m, on, ppu);
      const own = m.k === 'station' && !!stop && Math.hypot(m.p[0] - stop.p[0], m.p[1] - stop.p[1]) < 4;
      if (!at || overlap(at.box, field) < area(at.box) * 0.7 || (!own && veiled(m, ppu))) return [];
      if (!m.fountain && !own && at.tall < by(SEEN)) return [];
      const aside = Math.hypot((at.box[0] + at.box[2]) / 2 - cx, (at.box[1] + at.box[3]) / 2 - cy) / Math.hypot(field[2] - cx, field[3] - cy);
      return [{ m, at, own, worth: own ? Infinity : at.tall * (1 - ASIDE * Math.min(1, aside)) }];
    }).sort((a, b) => b.worth - a.worth);
    const taken = [];
    const towns = new Set();
    let left = by(BUDGET);
    for (const { m, at, own } of list) {
      if (!own && (covers1(at.box, shown.train) || covers1(at.box, shown.ways) || covers1(at.box, shown.roads))) continue;
      if ([...main, ...taken.map((v) => v.at)].some((v) => overlap(at.box, v.box) > (own ? BEHIND : HIDES) * Math.min(area(at.box), area(v.box)))) continue;
      if (m.fountain) {
        taken.push({ m, at });
        continue;
      }
      const costs = (weights[pictureOf(m)] || 0) + (shapeSheet(m) && !towns.has(m.t) ? weights[`shapes/${m.t}`] || 0 : 0);
      if (costs > left || taken.filter((v) => !v.m.fountain).length >= by(MOST)) continue;
      left -= costs;
      towns.add(m.t);
      taken.push({ m, at });
    }
    return taken.map(({ m }) => m);
  }
  /* one of them that would stand before the landmark that is shown */
  function before(m, { views }) {
    return views.some(({ on, ppu, star }) => {
      if (!star) return false;
      const [at, foot] = [box(m, on, ppu), on(...star.m.p)];
      return !!at && !!foot && overlap(at.box, [foot[0] - foot[2] * star.tall * 0.5, foot[1] - foot[2] * star.tall, foot[0] + foot[2] * star.tall * 0.5, foot[1] + 20]) > 0;
    });
  }

  /* ---------- what is there now ---------- */
  /* pictures: `asked`, `held` once they are here, and `failed` until the page goes elsewhere */
  const asked = new Set();
  const held = new Set();
  const failed = new Set();
  /* those told of that have their painting after all, until their shape stands */
  const settled = new Set();
  /* what stands, by its picture */
  const stands = new Map();
  let now = null;
  let next = null;
  let ground = null;
  /* the one that was last to come next */
  let due = null;
  let recent = [];
  let flight = 0;
  let since = 0;
  let all = [];
  const item = (m) => ({ thing: m, id: pictureOf(m) });

  /* the page has moved: `mix` as the story has it (stops.js), and `after`, the stop that comes then */
  let mix = null;
  let then = null;
  const turn = (to, after) => ([mix, then] = [to, after || null]);
  function seek() {
    const [a, b, t] = mix;
    all = W.marks.filter((m) => standsOverForest(m) && shapeSheet(m)).map((m) => ({ thing: m, id: shapeSheet(m) }));
    flight = t > LEANS && t < 0.97 ? 1 : 0;
    const was = now;
    const here = t < LEANS ? a : b;
    now = plan(here[0], here[2]);
    next = t >= LEANS ? null : then ? plan(then[0], then[2]) : b !== a ? plan(b[0], b[2]) : null;
    due = next || due;
    if (now.others.length || place(now.about)) ground = now;
    if (now === was) return;
    since = performance.now();
    failed.clear();
    recent = [now, ...recent.filter((v) => v !== now)].slice(0, KEPT);
    if (now.large.some(waited)) setTimeout(changed, PATIENCE + 50);
  }
  /* is this one of the large ones that a card tells of, with its shape still on its way? */
  const waited = ({ thing, id, px }) => tells.has(thing.id) && px >= by(LARGE) && !stands.has(id) && !settled.has(id);
  function patience() {
    for (const v of now.large) if (waited(v) && (failed.has(v.id) || performance.now() - since > PATIENCE)) settled.add(v.id);
  }
  /* the pubs and churches of this look: its own, or at a landmark those of the ground that it is on */
  const others = () => (!now ? [] : now.about.mark ? (ground?.others || []).filter((m) => !before(m, now)) : now.others);
  const wants = (p) => (p ? [...p.large, ...p.others.map(item)] : []);

  function load() {
    const order = [...wants(now), ...wants(next)];
    ask(order.filter(({ thing }) => tells.has(thing.id)), Infinity);
    if (covers() && spare()) ask([...order, ...all], AT_ONCE);
  }
  function ask(order, most) {
    for (const { id } of order) {
      if (asked.size >= most) return;
      if (asked.has(id) || held.has(id) || failed.has(id)) continue;
      asked.add(id);
      const done = (list) => () => {
        asked.delete(id);
        list.add(id);
        changed();
      };
      art.soon([id]).then(done(held), done(failed));
    }
  }
  /* is it where nobody sees it change? */
  function unseen(thing, on, ppu) {
    if (!thing.p) {
      const at = on(...thing.at);
      return !at || long(thing) * at[2] < by(TINY) * 0.8 || !overlap([at[0] - 40, at[1] - 40, at[0] + 40, at[1] + 40], [0, 0, size().w, size().h]);
    }
    const at = box(thing, on, ppu);
    return !at || at.tall < by(TINY) || !overlap(at.box, [0, 0, size().w, size().h]);
  }
  /* The pictures are given back here and nowhere else: what no look of late has, once the map has no use for it. The map hands over those that it is done with (`gives`) */
  const kept = () => new Set([...stands.keys(), ...[...recent, due, ground].flatMap(wants).map((v) => v.id), ...all.map((v) => v.id)]);
  function tidy() {
    const still = kept();
    for (const id of held)
      if (!still.has(id) && !using(id)) {
        held.delete(id);
        art.drop(id);
      }
  }
  /* once a frame, before the buildings are drawn */
  function step() {
    if (!mix) return tidy();
    seek();
    patience();
    const flat = Math.cos(to.pitch) * to.dist;
    const off = Math.hypot(cam.position.x - to.x - Math.sin(to.yaw) * flat, cam.position.y - Math.sin(to.pitch) * to.dist, cam.position.z - to.z - Math.cos(to.yaw) * flat);
    const free = calm() || !covers() || !!flight || off > FLIES * to.dist;
    const [on, ppu] = [lens(cam), unit() / Math.max(1, Math.hypot(cam.position.x - to.x, cam.position.y, cam.position.z - to.z))];
    const mine = new Map([...now.large, ...others().map(item), ...all].map((v) => [v.id, v.thing]));
    const always = new Set(all.map((v) => v.id));
    const coming = new Map((next?.large || []).map((v) => [v.id, v.thing]));
    for (const [id, thing] of [...mine, ...coming]) {
      if (stands.has(id) || !(held.has(id) || thing.fountain)) continue;
      if ((mine.has(id) && (free || always.has(id) || now.called.has(id) || (thing.local && performance.now() - since < LATE) || now.large.some((v) => v.id === id && waited(v)))) || unseen(thing, on, ppu)) {
        stands.set(id, thing);
        settled.delete(id);
      }
    }
    for (const [id, thing] of stands) {
      if (mine.has(id) || coming.has(id)) continue;
      if ((thing.local && free) || calm() || unseen(thing, on, ppu)) stands.delete(id);
    }
    tidy();
    load();
  }
  return {
    turn,
    step,
    /* does what this is the picture of stand there? */
    has: (id) => stands.has(id),
    failed: (id) => failed.has(id),
    /* is landmark `m` told of and its shape still on its way, so that its painting is not to be made large? */
    waits: (m) => !!now && tells.has(m.id) && now.large.some((v) => v.thing === m && waited(v)),
    /* the map is done with a picture: is it kept here for a look that may come back? */
    gives(id) {
      if (asked.has(id) || (held.has(id) && kept().has(id))) return true;
      held.delete(id);
      return false;
    },
    /* none of it: the plain map */
    leave() {
      mix = now = next = due = ground = null;
      recent = [];
      stands.clear();
    },
    plan,
    get now() {
      return now;
    },
  };
}
