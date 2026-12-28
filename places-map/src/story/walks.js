/* One walk at a time, as a line that lies on the land along its own streets and paths. It draws itself from its start to its end,
   with a numbered pin at each of its stops as it comes by, and out of the one that is being told springs its name. What the walk is called is on the page's own card,
   so the map does not say it. At each tree by it that pays a coin that comes up. The trees that stand in its way make room for it (story.js) */
import * as T from 'three';
import { COLOURS, broken, footed, laid, onLand, paced, parted, passing, poured, signed, stretches, strewn } from './walk-lines.js';
import { ROUTE } from './hunt.js';
import { LOOK, picture as load } from './signs.js';
import { clamp, lerp, smooth, xy } from '../util.js';

/* a beer's picture is this large */
const PINT = 96;
/* how large a pin is on a wide screen and on a phone, and the beer that stands over a pub's */
export const PIN = [32, 37];
export const BEER = [24, 24];
/* and the card with the coin of a tree and what it is worth, [wide, high], with the same edge round it as a name's has */
export const COIN = [41, 22];
/* and how tall the painted landmark is that a walk sets out from */
export const HALL = [84, 60];
/* and what "You" takes there with its bubble (you.js), [wide, high] */
export const YOU = [49, 62];
/* in seconds: the walk before goes, the camera is nearly there and its name comes, and the line sets out (`paced`). A stop's name comes just after
   its pin, when the one before has gone back into its own, and so long after the last of them all is told */
const GOING = 0.25;
const WAIT = 0.5;
const OFF = 0.5;
const POP = 0.42;
const LATER = 0.2;
const BACK = 0.2;
const TOLD = 1;
/* Before a walk that has a way to it from a station sets out, the app's dashes come from there to where it begins, from so long after `OFF` until so long, and the
   walk's own line sets out after `LEADS`. Its first stop is read while the camera goes from all of that way to the walk (`stops.js`), and the dashes are then so quiet */
const COMES = [0.05, 1.95];
const LEADS = 2.3;
const NEARS = [2.1, 3.7];
const QUIET = 0.72;
/* One that sets out from a station has its train instead: that comes in from so long after `OFF` until so long, with the station's name over it once the camera is nearly there (`named`).
   So long after it stands "You" gets off where the name was, and then the walk's own line sets out and the camera draws back to all of the walk */
export const TRAIN = { named: 0.45, comes: [0.5, 4], off: 0.15, leads: 5.4, nears: [4.9, 6.4] };
/* how much of its last stretch it still has to go, `k` of the way through that time: it runs in evenly for so long, and then brakes until it stands */
const EVEN = 0.3;
export const brakes = (k) => (k < EVEN ? 1 - (2 * k) / (1 + EVEN) : (1 - clamp(k, 0, 1)) ** 2 / (1 - EVEN * EVEN));
/* The pin that the line has just come to is so much larger than the others for as long as it is the newest, and once it is up it pulses twice, each time by so
   much more and for so long */
const NEWEST = 0.28;
const PULSE = 0.24;
const BEAT = 0.36;
const UP = 0.34;
/* Where the line waits for something to be read, the pin then breathes until that goes on: so much larger, and so many times */
const BREATH = 0.13;
const BREATHS = 2;
/* landmarks within so many map units of where a walk sets out can be in the picture with it */
const AROUND = 60;
/* On a walk with pubs the pins are this far apart, in pixels. A pub's beer comes so long after its pin, and bounces for this long */
export const CROWD = 8;
const POURED = 0.3;
/* a coin bounces as a beer does, and then pulses once, by so much */
const SHINE = 0.22;
const SETTLES = 1;
/* It lies close to the ground, or from the camera's slant it would be beside its street. Trees have made way this far behind its head */
export const HIGH = 0.03;
const ROOM = 1.5;
/* Half as wide as its colour is, and its pale edge, in pixels, with so much of that on a phone. The ribbon has room for its shadow, and for
   its head, which is larger */
const [INK, EDGE] = [4.6, 7.1];
const SLIM = 0.8;
const REACH = 14;
/* and how much of it is seen through what stands in front of it */
const THROUGH = 0.7;
/* the colours of the walks are for a pale ground, and at night they glow a little */
const GLOW = [1.4, 0.04];
const FONT = '700 52px "Roboto Slab", serif';
/* a pin's picture is this large, and the pin in it */
const SHEET = 112;
const DISC = 96;
/* The names' letters, in pixels, on a wide screen and on a phone. Their pictures are drawn so many times as large */
const LETTERS = [16, 15];
/* with less than this of the screen's height for the walk they are smaller, but no smaller than this share */
const ROOMY = 240;
const LOW = 0.86;
const lettering = (px) => `700 ${px}px "Roboto Slab", serif`;
const FINE = 3;
const EDGES = 6;
const CREAM = '#fffdf7';
/* the map's own light spring, from 0 to 1 */
const spring = (k) => {
  const q = Math.min(1, k) - 1;
  return Math.max(1e-4, 1 + 2.7 * q * q * q + 1.7 * q * q);
};

/* over its size and back under it, less each time */
const bounce = (s) => (s >= SETTLES ? 1 : Math.max(1e-4, 1 - Math.exp(-4.6 * s) * Math.cos(11 * s) * (1 - s / SETTLES)));
const pulse = (s) => (s > 0 && s < 2 * BEAT ? PULSE * Math.sin((s / BEAT) * Math.PI) ** 2 : 0);
/* `s`: seconds since the line came to the pin */
const shine = (s) => (s > SETTLES && s < SETTLES + BEAT ? SHINE * Math.sin(((s - SETTLES) / BEAT) * Math.PI) ** 2 : 0);
const breath = (s, reads) => {
  const k = (s - UP - 2 * BEAT) / (reads - UP - 2 * BEAT);
  return k > 0 && k < 1 ? BREATH * Math.sin(k * BREATHS * Math.PI) ** 2 : 0;
};

/* A line and nothing else is there whole. It comes up in so many seconds while the one before it goes, and the trees make way for it after that */
const FADE = 0.3;
const atOnce = ({ long }) => ({ calls: [], trees: [], marks: [0, long], ends: 0, at: () => long, when: () => 0 });

const canvas = (size) => {
  const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const g = c.getContext('2d');
  g.shadowColor = 'rgba(10,20,5,.55)';
  g.shadowBlur = 7;
  return [c, g];
};
/* at night the colours are a little lighter, and still dark enough for pale letters */
const shade = (colour, dusk) => {
  const c = new T.Color(colour);
  if (dusk) c.multiplyScalar(1.12).addScalar(0.012);
  return c.getStyle();
};
/* a walk that the page has drawn by its own clock keeps up with that, also where frames are few */
const SOON = 2;
/* from one line of a name to the next */
const TALL = 1.2;
function pin(n, colour, dusk) {
  const [c, g] = canvas(SHEET);
  const [mid, r] = [SHEET / 2, DISC / 2];
  g.fillStyle = CREAM;
  g.beginPath();
  g.arc(mid, mid, r, 0, 7);
  g.fill();
  g.shadowColor = 'transparent';
  g.fillStyle = shade(colour, dusk);
  g.beginPath();
  g.arc(mid, mid, r - 8, 0, 7);
  g.fill();
  g.fillStyle = CREAM;
  g.font = FONT;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(n, mid, mid + 3);
  return c;
}
/* a coin and what it is worth, on a card as the names of the stops are */
function purse(coin, colour, dusk) {
  const [w, h] = COIN;
  const c = Object.assign(document.createElement('canvas'), { width: Math.ceil((w + 2 * EDGES) * FINE), height: Math.ceil((h + 2 * EDGES) * FINE) });
  const g = c.getContext('2d');
  g.scale(FINE, FINE);
  g.shadowColor = 'rgba(10,20,5,.5)';
  g.shadowBlur = 4 * FINE;
  g.shadowOffsetY = FINE;
  g.fillStyle = LOOK[dusk][0];
  g.beginPath();
  g.roundRect(EDGES, EDGES, w, h, h / 2);
  g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = shade(colour, dusk);
  g.lineWidth = 1.5;
  g.stroke();
  g.drawImage(coin, EDGES + 2.5, EDGES + 2.5, h - 5, h - 5);
  g.fillStyle = LOOK[dusk][1];
  g.font = lettering(14);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('+1', EDGES + (h + w) / 2 - 2.5, EDGES + h / 2 + 1);
  return c;
}
/* where a stop is, without what there is to see there after a colon: the page's card has all of its name */
const label = ({ name }) => name.split(':')[0];
/* a name on its card, as the towns' are, with an edge in the walk's colour */
function plate({ box: [l, t, r, b], words, lines }, px, colour, dusk) {
  const [w, h] = [r - l, b - t];
  const c = Object.assign(document.createElement('canvas'), { width: Math.ceil((w + 2 * EDGES) * FINE), height: Math.ceil((h + 2 * EDGES) * FINE) });
  const g = c.getContext('2d');
  g.scale(FINE, FINE);
  g.shadowColor = 'rgba(10,20,5,.5)';
  g.shadowBlur = 4 * FINE;
  g.shadowOffsetY = FINE;
  g.fillStyle = LOOK[dusk][0];
  g.beginPath();
  g.roundRect(EDGES, EDGES, w, h, Math.min(h / 2, 15));
  g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = shade(colour, dusk);
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = LOOK[dusk][1];
  g.font = lettering(px);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((line, i) => g.fillText(line, words - l + EDGES, EDGES + h / 2 + (i - (lines.length - 1) / 2) * px * TALL + px * 0.06));
  return c;
}

/* The line is a ribbon as wide on the screen from anywhere, laid twice: its pale edge, and its colour over all of that, so that it
   is one line round a corner and where it crosses itself. Each corner has how far along it is, its side, and where its stretch begins and ends */
function ribbon({ runs }) {
  const [pos, side, along, index] = [[], [], [], []];
  for (const layer of [0, 1])
    for (const r of runs)
      r.forEach((p, i) => {
        const [a, b] = [r[Math.max(0, i - 1)], r[Math.min(r.length - 1, i + 1)]];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const n = pos.length / 3;
        for (const s of [-1, 1]) {
          pos.push(p[0], layer, p[1]);
          side.push(((a[1] - b[1]) / l) * s, ((b[0] - a[0]) / l) * s);
          along.push(p[2], s, r[0][2], r.at(-1)[2]);
        }
        if (i) index.push(n - 2, n - 1, n, n, n - 1, n + 1);
      });
  const g = new T.BufferGeometry();
  for (const [name, values, size] of [['position', pos, 3], ['side', side, 2], ['along', along, 4]]) g.setAttribute(name, new T.Float32BufferAttribute(values, size));
  return g.setIndex(index);
}
const dec = (v) => v.toFixed(1);
const inking = (uniforms, under) => new T.ShaderMaterial({
  uniforms: { ...uniforms, share: { value: under ? THROUGH : 1 } },
  depthTest: !under,
  transparent: true,
  depthWrite: false,
  side: T.DoubleSide,
  /* the land's own alpha is kept */
  blending: T.CustomBlending,
  blendSrc: T.SrcAlphaFactor,
  blendDst: T.OneMinusSrcAlphaFactor,
  blendSrcAlpha: T.ZeroFactor,
  blendDstAlpha: T.OneFactor,
  /* it goes on a little past its ends, which are round */
  vertexShader: `attribute vec2 side;attribute vec4 along;uniform float unit;varying vec3 at;varying vec2 ends;
    void main(){
      float end=along.x==along.z?-1.:along.x==along.w?1.:0.,far=${REACH}.*unit;
      at=vec3(along.y*${REACH}.,along.x+end*far,position.y);ends=along.zw;
      vec2 p=position.xz+(side+vec2(side.y,-side.x)*along.y*end)*far;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p.x,${HIGH},p.y,1.);
    }`,
  /* how far a place is from the line that there is so far, whose head is larger while it goes; and steps go along it */
  fragmentShader: `uniform float on,share,head,going,unit,now,night,dashed,turn;uniform vec3 ink,dusky;varying vec3 at;varying vec2 ends;
    void main(){
      float x=abs(at.x),past=max(ends.x-at.y,at.y-min(head,ends.y))/unit,a;
      float off=min(past>0.?length(vec2(x,past)):x,length(vec2(x,(at.y-head)/unit))-2.4*going);
      vec3 c,cream=mix(vec3(1.,.97,.87),vec3(.5,.55,.58),night);
      if(dashed>.5){
        float wide=mix(${dec(DASHES.ink[0])},${dec(DASHES.ink[1])},night),edge=mix(${dec(DASHES.edge[0])},${dec(DASHES.edge[1])},night);
        if(at.z<.5){
          float pale=smoothstep(edge+.5,edge-.5,off);
          c=mix(vec3(.03,.06,.02),mix(vec3(1.),vec3(.003,.004,.005),night),pale);a=max(pale,smoothstep(edge+3.4,edge-.5,off)*.42);
        }else{
          float f=mod((at.y-turn)/unit+(turn>0.?${dec(DASHES.long / 2)}:0.),${dec(DASHES.apart)})-${dec(DASHES.long / 2)},g=abs(f>${dec(DASHES.apart / 2)}?f-${dec(DASHES.apart)}:f);
          float dash=max(off,length(vec2(max(0.,g-${dec(DASHES.long / 2)}),x)));
          c=mix(ink,dusky,night);a=smoothstep(wide+.5,wide-.5,min(dash,length(vec2(x,(at.y-head)/unit))-2.4*going));
        }
      }else if(at.z<.5){
        float pale=smoothstep(${EDGE}+.5,${EDGE}-.5,off);
        c=mix(vec3(.03,.06,.02),cream,pale);a=max(pale,smoothstep(${EDGE}+3.4,${EDGE}-.5,off)*.42);
      }else{
        c=mix(ink,min(ink*${GLOW[0]}+${GLOW[1]},1.),night);a=smoothstep(${INK}+.5,${INK}-.5,off);
        float f=fract(at.y/unit/16.-now*.9)-.5;
        c=mix(c,cream,smoothstep(2.6,1.8,length(vec2(f*16.*.62,x))));
      }
      a*=on*share;
      if(a<.01)discard;
      gl_FragColor=vec4(c,a);
      #include <colorspace_fragment>
    }`,
});

/* What the line of the way to the cows has in place of the steps: the app's own dashes (drawSelectedRoute, js/renderer.js), 10 pixels long and 8 apart with round ends, half as
   wide as the line and as its edge are there, by day and at night */
export const DASHES = { long: 10, apart: 18, ink: [2.5, 1.5], edge: [4.5, 3] };

/* `settled(id)`: where that walk will be on the screen (story.js), and `tall(m, ppu)`: how tall landmark `m` is drawn from there, in map units, with so many pixels to one of them. `reached(id, n, been)` is told which stop the line of walk `id` has come to, by its place
   among the walk's stops, and all those where it has `been`, and then by which of its trees that pay a coin, and the one that it is at just now, or null.
   `n` is null too as it sets out and once all of it is told. `comes(id, far)`: how far the line is among all of these, 1.5 half way from the second to the third.
   `halts(id)`: the train to walk `id` is on its way in, and with null it has come */
export function walks({ W, scene, base, night, changed, cam, size, phone, settled = () => null, tall = () => 0, reached = () => {}, comes = () => {}, halts = () => {} }) {
  let list = [];
  const extra = {};
  const routes = new Map();
  let picked = -1;
  /* the page shows each stop of it as the line comes there (`paced`) */
  let reads = false;
  /* and waits at so many of its trees, whose box the page opens */
  let most = Infinity;
  /* and how quick it is, and in what time all of it is to be told (`paced`) */
  let haste = {};
  /* only its line is wanted, whole at once: no pins, coins or names, no train and no way to it, as the page goes by one walk after the other */
  let bare = false;
  /* that, or the way to the cows, and if only the line of that is wanted */
  let want = -1;
  let plain = false;
  /* seconds since that one was asked for */
  let asked = 0;
  /* the walk that there is: { id, route, pace, by, age, on, dusk, marks, beers, coins, plates, told, whole }, with a mark for each of its pins, a beer for
     each of its pubs, a coin for each tree that pays one, a plate for each name, how many of its stops and trees it has come to, and if it was all there at once */
  let now = null;
  let lines = [];
  /* what the lines have to draw while there is no walk: nothing that can be seen, only so that their shader is there before the first */
  const nothing = ribbon({ runs: [] }).setAttribute('position', new T.Float32BufferAttribute(3, 3));
  /* the line that went by before, while it goes: { on, by, long } */
  let past = [];
  let old = null;
  let dead = false;
  /* the way to each walk from its station, laid as a walk is, and how much of the way from all of that to the walk itself the camera has come */
  const ways = new Map();
  const leads = new Map();
  let dashes = [];
  const u = { turn: { value: 0 }, ink: { value: new T.Color() }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, unit: { value: 0.03 }, now: { value: 0 }, night, dashed: { value: 0 }, dusky: { value: new T.Color() } };
  const led = { ...u, turn: { value: 0 }, ink: { value: new T.Color(ROUTE[0]) }, dusky: { value: new T.Color(ROUTE[1]) }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, dashed: { value: 1 } };
  const gone = { ...u, ink: { value: new T.Color() }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, dashed: { value: 0 }, turn: { value: 0 } };
  const trod = new T.Vector2();
  const V = new T.Vector3();

  /* The page may look at a walk before it has handed them over. There is nothing to remember of it then */
  function route(id) {
    if (!routes.has(id) && list[id]) routes.set(id, laid(W, list[id]));
    return routes.get(id) || null;
  }
  function wayTo(id) {
    if (!ways.has(id) && list[id]) ways.set(id, (list[id].way && route(id) && laid(W, list[id].way)) || null);
    return ways.get(id) || null;
  }
  /* the train that the page has for it, { line, station, from }, where it sets out from its station itself */
  const trainTo = (id) => (route(id) && list[id].train) || null;
  const before = (id) => (wayTo(id) ? LEADS : trainTo(id) ? TRAIN.leads : 0);
  /* a picture that keeps its size on the screen, over all else. It is made as it comes up, so they are not all made in one frame */
  function picture({ at, order, draw, what }) {
    const map = new T.CanvasTexture(draw());
    map.colorSpace = T.SRGBColorSpace;
    const o = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false, toneMapped: false }));
    o.position.set(at[0], HIGH, at[1]);
    o.renderOrder = order;
    o.name = what;
    scene.add(o);
    return o;
  }
  /* The pictures of the coin and the beer: only once the reader comes near to the walks */
  let beer = null;
  let coin = null;
  function near() {
    if (!coin && list.some(({ trees = [] }) => trees.length))
      load(`${base}coin-front.webp`).then((img) => {
        coin = img;
        if (!dead) changed();
      });
    if (!beer && list.some(({ stops = [] }) => stops.some((s) => s[3]?.pub)))
      load(`${base}../map-icons/beer.png`).then((img) => {
        beer = img;
        if (!dead) changed();
      });
  }
  function begin(id, trail) {
    const { colour } = list[id];
    const it = { id, route: route(id), by: passing(route(id)), age: asked - WAIT, on: plain ? 0 : 1, dusk: night.value > 0.5 ? 1 : 0, told: 0, whole: false, plates: [], plan: null, seen: null, head: 0 };
    it.bare = plain;
    it.way = trail || plain ? null : wayTo(id);
    it.train = trail || plain ? null : trainTo(id);
    it.off = plain ? 0 : OFF + (trail ? 0 : before(id));
    it.reads = reads && !trail;
    it.most = most;
    it.pace = plain ? atOnce(it.route) : paced(it.route, it.reads, it.most, haste);
    if (plain) it.age = 0;
    const { pins, trees } = plain ? { pins: [], trees: [] } : it.route;
    it.marks = pins.map(({ at, n, reads: secs }, i) => ({ at, t: it.off + it.pace.calls[it.route.calls.findIndex(([k]) => k === i)], order: 60 - n, what: `pin ${n}`, draw: () => pin(n, colour, it.dusk), age: 0, near: 0, beat: 0, secs }));
    it.beers = pins.flatMap(({ at, n, pub }, i) => (pub ? [{ i, at, order: 62, what: `beer ${n}`, draw: pint }] : []));
    it.coins = trees.map(({ at, i }, n) => ({ at, t: it.off + it.pace.trees[n], order: 63, what: `coin ${i + 1}`, draw: () => purse(coin, colour, it.dusk) }));
    now = it;
    if (!plain) reached(id, null, [], []);
    near();
    const g = ribbon(now.route);
    for (const o of lines) o.geometry = g;
    if (it.way) {
      const g = ribbon(it.way);
      for (const o of dashes) o.geometry = g;
    }
    u.ink.value.set(colour);
    u.dashed.value = list[id].dusky ? 1 : 0;
    if (list[id].dusky) u.dusky.value.set(list[id].dusky);
    /* where a walk goes back along the way that it came, the dashes lie on those that are there: they are counted from the place where it turns */
    const [back] = list[id].turns || [];
    const to = back && xy(...back);
    u.turn.value = to ? now.route.runs.flat().reduce((a, b) => (Math.hypot(b[0] - to[0], b[1] - to[1]) < Math.hypot(a[0] - to[0], a[1] - to[1]) ? b : a))[2] : 0;
  }
  const pint = () => {
    const [c, g] = canvas(PINT + 8);
    g.drawImage(beer, 4, 2, PINT, PINT);
    return c;
  };
  const pictures = () => [...now.marks, ...now.beers, ...now.coins, ...now.plates];
  function end() {
    if (!now) return;
    if (now.called) halts(null);
    for (const o of [...lines, ...dashes]) {
      o.geometry.dispose();
      o.geometry = nothing;
    }
    for (const { o } of pictures()) drop(o);
    now = null;
  }
  /* the line that is on makes way for the next, which comes up as it goes */
  function part() {
    forget();
    for (const o of past) o.geometry = lines[0].geometry;
    for (const o of lines) o.geometry = nothing;
    gone.ink.value.copy(u.ink.value);
    gone.head.value = now.route.long;
    old = { on: now.on, by: now.by, long: now.route.long };
    now = null;
  }
  function forget() {
    if (!old) return;
    past[0].geometry.dispose();
    for (const o of past) {
      o.geometry = nothing;
      o.visible = false;
    }
    old = null;
  }
  function drop(o) {
    if (!o) return;
    o.removeFromParent();
    o.material.map.dispose();
    o.material.dispose();
  }
  /* The painted landmarks in view, [left, top, right, bottom, does the walk stop there], `on` being where a place is on the screen. The one that a walk sets out from is drawn larger */
  function faces(on, marks = W.marks) {
    const { hall, start, runs: [[[x, y]]] } = now.route;
    const [a, b] = [on(x, y), on(x + 1, y)];
    const ppu = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return marks.filter(({ p }) => Math.hypot(p[0] - x, p[1] - y) < AROUND).map((m) => {
      const high = m === hall ? HALL[phone() ? 1 : 0] : tall(m, ppu) * ppu;
      const [mid, foot] = on(...(m === hall ? start : m.p));
      const half = Math.min(0.4, (0.45 * (m.W || m.H)) / m.H) * high;
      return [mid - half, foot - high, mid + half, foot, now.route.pins.some((o) => o.mark === m)];
    });
  }
  /* the pins step aside from one another, and off the faces of the landmarks that the walk stops at, with room for the one that is larger just now. Pubs leave room for their beers */
  const apart = (on, wide) => parted(footed(now.route, now.route.pins.map(({ at }) => on(...at)), wide), wide + (now.beers.length ? CROWD : 2), faces(on, now.route.pins.flatMap(({ mark }) => mark || [])), wide * (1 + NEWEST));
  /* Where the pins stand on the screen and where their marks are put, for this frame. `apart` is 40 rounds of stepping aside, so it
     is asked again only when the camera has moved, or what it goes by has: the size of the marks, the room for beers, or a face */
  let [noted, anew] = [0, false];
  const note = (v) => {
    if (now.last[noted] !== v) {
      now.last[noted] = v;
      anew = true;
    }
    noted++;
  };
  function pinned(place, wide) {
    const { w, h } = size();
    const { pins, runs: [[[x, y]]] } = now.route;
    now.last ||= [];
    now.stopped ||= pins.flatMap(({ mark }) => mark || []);
    [noted, anew] = [0, false];
    cam.matrixWorldInverse.elements.forEach(note);
    cam.projectionMatrix.elements.forEach(note);
    for (const v of [w, h, wide, now.beers.length]) note(v);
    V.set(x, HIGH, y).project(cam);
    const [ax, ay] = [V.x, V.y];
    V.set(x + 1, HIGH, y).project(cam);
    const ppu = Math.hypot(((V.x - ax) * w) / 2, ((V.y - ay) * h) / 2);
    for (const m of now.stopped) {
      note(m.p[0]);
      note(m.p[1]);
      note(tall(m, ppu));
    }
    if (anew || !now.pinned) now.pinned = { on: pins.map(({ at }) => place(...at)), put: apart(place, wide) };
    return now.pinned;
  }
  /* where every name goes, worked out from where the camera will be. The one that is up already is made anew when the screen changes */
  function name() {
    const seen = settled(now.id);
    if (!seen || seen === now.seen) return;
    const { route: { runs, pins, trees, calls }, plates } = now;
    const small = phone() ? 1 : 0;
    const wide = PIN[small];
    const px = LETTERS[small] * clamp((seen.room[3] - seen.room[1]) / ROOMY, LOW, 1);
    const g = document.createElement('canvas').getContext('2d');
    const room = (text) => {
      g.font = lettering(px);
      /* the same few words are asked for again and again */
      const known = new Map();
      const long = (v) => known.get(v) ?? known.set(v, g.measureText(v).width).get(v);
      return [1, 2, 3].slice(0, text.split(' ').length).map((n) => {
        const lines = broken(text, n, long);
        return [Math.max(...lines.map(long)), (lines.length - 1) * px * TALL + px + 12, lines];
      });
    };
    const at = apart(seen.on, wide);
    const pint = BEER[small];
    /* no name or coin lies over the face of a landmark, or over "You" at the station */
    const looks = faces(seen.on);
    const blocks = [];
    if (now.way) {
      const [x, y] = seen.on(...now.way.runs[0][0]);
      blocks.push([x - YOU[0] / 2, y - YOU[1], x + YOU[0] / 2, y + 8]);
    }
    /* a beer goes a little further out with its pin while that is the newest */
    const pours = poured(at, pins.map((p) => p.pub), wide, pint);
    const comes = pins.map((_, i) => calls.find(([k]) => k === i)[1]);
    const until = pins.map((_, i) => calls[calls.findLastIndex(([k]) => k === i) + 1]?.[1] ?? Infinity);
    const beers = pours.flatMap((o, i) => (o ? [1, 1 + NEWEST].map((k) => [at[i][0] + o[0] * k, at[i][1] + o[1] * k, pint, comes[i]]) : []));
    const flat = runs.flat();
    const every = Math.max(1, Math.floor(flat.length / 60));
    const names = pins.map((p) => room(label(p)));
    const way = flat.filter((_, i) => i % every === 0).map(([x, y]) => seen.on(x, y));
    const how = { pins: at, pin: wide, comes, until, way, room: seen.room, names, rounds: beers, faces: looks };
    /* The coins go by their trees, round the name that is up as they come if that costs little, and the names then go round them. The newest pin is larger */
    const first = signed({ ...how, blocks });
    const places = trees.map((c) => seen.on(...c.at));
    const strews = strewn(places, COIN, { rounds: [...at.map((p) => [...p, wide * (1 + NEWEST)]), ...beers], boxes: [...looks, ...blocks], names: trees.map(({ d }) => first[calls.findLast(([, to]) => to <= d)?.[0]]?.box), room: seen.room });
    const cards = strews.map(([x, y], i) => [places[i][0] + x - COIN[0] / 2, places[i][1] + y - COIN[1] / 2, places[i][0] + x + COIN[0] / 2, places[i][1] + y + COIN[1] / 2, trees[i].d]);
    const spots = signed({ ...how, blocks: [...blocks, ...cards] });
    now.plan = { pours, strews };
    now.seen = seen;
    const { colour } = list[now.id];
    for (const { o } of plates) drop(o);
    now.plates = spots.map((spot, i) => {
      const it = { ...spot, lines: names[i][spot.lines - 1][2] };
      return { spot: it, mark: at[i], what: label(pins[i]), k: plates[i]?.k || 0, order: 32, draw: () => plate(it, px, colour, now.dusk) };
    });
  }

  function along(d) {
    const { marks } = now.pace;
    const k = Math.max(0, marks.findLastIndex((at) => at <= d + 1e-6));
    const next = marks[k + 1] - marks[k];
    const far = k + (next > 0 ? clamp((d - marks[k]) / next, 0, 1) : 0);
    if (Math.abs(far - (now.far || 0)) < 0.004 && (far === now.far || d < marks.at(-1))) return;
    now.far = far;
    comes(now.id, far);
  }

  /* `px`: a pixel of the page, for what keeps its size on the screen */
  function stand(dt, there, px) {
    const { w, h } = size();
    const wide = PIN[phone() ? 1 : 0];
    const { pins, calls } = now.route;
    const place = (x, y) => {
      V.set(x, HIGH, y).project(cam);
      return [((V.x + 1) / 2) * w, ((1 - V.y) / 2) * h];
    };
    const { on, put } = pinned(place, wide);
    const age = now.age - now.off;
    const all = age >= now.pace.ends + TOLD;
    const come = now.pace.calls.filter((t) => age >= t).length;
    const by = now.pace.trees.filter((t) => age >= t).length;
    /* the tree that the line has come to since its last stop */
    const tree = by && (!come || now.pace.trees[by - 1] > now.pace.calls[come - 1]) ? now.route.trees[by - 1].i : null;
    /* the pin of the last stop stays the newest as the line goes by a tree that it does not wait at */
    const waited = Math.min(by, now.most);
    const telling = !come || (now.reads && waited && now.pace.trees[waited - 1] > now.pace.calls[come - 1]) ? -1 : calls[come - 1][0];
    const newest = all ? -1 : telling;
    const tell = (n, ...at) => reached(now.id, n, calls.slice(0, come).map(([i]) => pins[i].n - 1), now.route.trees.slice(0, by).map(({ i }) => i), ...at);
    /* the page has all of the stops in a list then */
    if (!now.told && come > 1) now.whole = true;
    if (now.told < come + by) {
      now.told = come + by;
      tell(come ? pins[calls[come - 1][0]].n - 1 : null, tree);
    }
    if (all && now.told === come + by) {
      tell(null, null);
      now.told++;
    }
    /* how far aside it is of the place that it stands for */
    const aside = (k) => [put[k][0] - on[k][0], put[k][1] - on[k][1]];
    let busy = false;
    const show = (m, scale, full, [x, y]) => {
      m.o.center.set(0.5 - x / full[0], 0.5 + y / full[1]);
      m.o.scale.set(full[0] * px * scale, full[1] * px * scale, 1);
      m.o.material.opacity = now.on * there;
      m.o.visible = there > 0;
    };
    now.marks.forEach((m, i) => {
      if (now.age < m.t || now.age <= 0) return;
      m.o ||= picture(m);
      m.age += dt;
      busy ||= m.age < POP;
      const goal = i === newest ? 1 : 0;
      m.beat = goal ? m.beat + dt : 0;
      busy ||= goal && m.beat < Math.max(now.reads ? m.secs : 0, UP + 2 * BEAT);
      m.near += Math.max(-dt / BACK, Math.min(dt / BACK, goal - m.near));
      busy ||= m.near !== goal;
      m.o.renderOrder = goal ? 61 : m.order;
      const near = smooth(0, 1, m.near);
      m.big = 1 + NEWEST * near;
      const big = m.big + (pulse(m.beat - UP) + (now.reads && m.secs ? breath(m.beat, m.secs) : 0)) * near;
      const full = (wide * SHEET) / DISC;
      const [x, y] = aside(i);
      /* it grows from its own middle */
      const grown = spring(m.age / POP) * big;
      show(m, grown, [full, full], [x / grown, y / grown]);
    });
    name();
    for (const b of now.beers) {
      const m = now.marks[b.i];
      if (!beer || !now.plan || !m.o || m.age < POURED) continue;
      b.o ||= picture(b);
      b.age = (b.age || 0) + dt;
      busy ||= b.age < SETTLES;
      b.o.material.color.setScalar(1 - 0.2 * night.value);
      const full = (BEER[phone() ? 1 : 0] * (PINT + 8)) / PINT;
      const s = bounce(b.age);
      const [[x, y], [right, down]] = [aside(b.i), now.plan.pours[b.i]];
      /* it stays on its pin as that grows, but does not beat with it, and comes up out of it */
      const [sx, sy] = [x + right * m.big, y + down * m.big + ((1 - s) * full) / 2];
      show(b, s, [full, full], [sx / s, sy / s]);
    }
    now.coins.forEach((c, i) => {
      if (!coin || !now.plan || now.age < c.t) return;
      c.o ||= picture(c);
      c.age = (c.age || 0) + dt;
      busy ||= c.age < SETTLES + BEAT;
      c.o.material.color.setScalar(1 - 0.12 * night.value);
      const full = COIN.map((v) => v + 2 * EDGES);
      const s = bounce(c.age) * (1 + shine(c.age));
      const [x, y] = now.plan.strews[i];
      show(c, s, full, [x / s, (y + ((1 - Math.min(1, s)) * COIN[1]) / 2) / s]);
    });
    /* Only the stop that is being told has its name there, and the last one keeps it. One that was all there at once has only its pins */
    now.plates.forEach((m, i) => {
      const up = !now.whole && i === telling && age >= now.pace.calls[come - 1] + LATER - 1e-6;
      if (!up && !m.k) return;
      m.k = Math.max(0, Math.min(1, m.k + (up ? dt / POP : -dt / BACK)));
      busy ||= m.k !== (up ? 1 : 0);
      if (!m.k) {
        /* one that was made anew as it went has no picture yet */
        if (m.o) m.o.visible = false;
        return;
      }
      m.o ||= picture({ ...m, at: pins[i].at });
      m.o.renderOrder = i === newest ? 33 : m.order;
      const [l, t, r, b] = m.spot.box;
      const [x, y] = aside(i);
      const s = up ? spring(m.k) : smooth(0, 1, m.k);
      const full = [r - l + 2 * EDGES, b - t + 2 * EDGES];
      /* out of the middle of its mark, and back into it: that stays where it is however large the name is just now */
      show(m, s, full, [x / s + (l + r) / 2 - m.mark[0], y / s + (t + b) / 2 - m.mark[1]]);
    });
    return busy;
  }

  /* The lines have nothing to draw yet, but the graphics card makes their shader for that now, while nothing moves */
  function rule() {
    if (lines.length || dead) return;
    lines = [true, false].map((under, i) => Object.assign(new T.Mesh(nothing, inking(u, under)), { renderOrder: 19 + i, frustumCulled: false }));
    /* under the walk's own */
    dashes = [true, false].map((under, i) => Object.assign(new T.Mesh(nothing, inking(led, under)), { renderOrder: 17 + i, frustumCulled: false, name: 'way' }));
    past = [true, false].map((under, i) => Object.assign(new T.Mesh(nothing, inking(gone, under)), { renderOrder: 17 + i, frustumCulled: false, visible: false, name: 'past' }));
    scene.add(...lines, ...dashes, ...past);
  }

  return {
    /* how far along the walk the trees have made way, and how much of it there is */
    trod,
    route,
    /* the way to walk `id` from its station, or null, and how much of the way from all of that to the walk itself the camera is to be: 1 for one with none */
    way: wayTo,
    lead: (id) => (before(id) ? leads.get(id) || 0 : 1),
    train: trainTo,
    /* The train to the walk that is there: { id, train, far: how much of its last stretch it still has to go, stands, off: "You" is out of it, until the walk's first pin comes up there }, or null once it may go again. One that is
       there at once, without movement, stays */
    get arrival() {
      if (!now?.train || !(now.on > 0) || (leads.get(now.id) >= 1 && !now.stood)) return null;
      const s = now.age - OFF;
      const [from, to] = TRAIN.comes;
      return { id: now.id, train: now.train, far: brakes((s - from) / (to - from)), stands: s >= to, off: s >= to + TRAIN.off && s < TRAIN.leads };
    },
    /* how far along it the walk that is there comes by a tree, or null with none */
    get by() {
      return (old || now)?.by || null;
    },
    /* The page's walks, once: each is told if some of it is on this land, if it sets out there, and its colour */
    take(all) {
      list = Object.assign([...all], extra);
      ways.clear();
      all.forEach((w, i) => Object.assign(w, { shown: stretches(W, w.line).length > 0, near: !!(w.at && onLand(W, xy(...w.at))), ...(w.dashes ? { colour: ROUTE[0], dusky: ROUTE[1] } : { colour: COLOURS[i % COLOURS.length] }) }));
      rule();
      document.fonts?.load(FONT).catch(() => {});
    },
    /* one that is not among them, by its own name `id`: { line, colour, dusky }, a line in dashes and nothing more. It takes the place of the one before */
    lay(id, way) {
      extra[id] = list[id] = way;
      routes.delete(id);
      ways.delete(id);
      if (now?.id === id) end();
      rule();
    },
    near,
    /* where the card with the coin of tree `i` of the walk is on the screen, for the page's own coin to come out of, or null while it is not there */
    coin(i) {
      const n = now ? now.route.trees.findIndex((tree) => tree.i === i) : -1;
      if (!now?.plan || !now.coins[n]?.o?.visible) return null;
      const [{ w, h }, [x, y], [right, down]] = [size(), now.coins[n].at, now.plan.strews[n]];
      V.set(x, HIGH, y).project(cam);
      return [((V.x + 1) / 2) * w + right, ((1 - V.y) / 2) * h + down];
    },
    /* how many seconds it is from then until all of that walk is told, or null with none of it on the land. `how`: { reads, trees: at how many of its trees the line waits, quick,
       within: the most that this is to be }, or { bare: true } for its line and nothing else */
    pick(id, how = {}) {
      bare = !!how.bare;
      /* the one that the camera leaves is seen as it was until then */
      if (id !== picked) for (const known of [...leads.keys()]) if (known !== picked) leads.delete(known);
      if (id !== picked) leads.delete(id);
      [picked, reads, most] = [id, !!how.reads, how.trees ?? Infinity];
      const there = route(id);
      const rest = WAIT + OFF + (there ? before(id) : 0) + TOLD;
      haste = { quick: how.quick, within: (how.within ?? Infinity) - rest };
      return there && (bare ? FADE : rest + paced(there, reads, most, haste).ends);
    },
    /* `dist`: how far off the camera is. True while something of it is on its way. With no movement wanted, or for as long as the reader has stopped it
       (`halted`), a walk is all there and told to its end at once. `trail`: the way to the cows that the camera goes along, or the walk to Woodford's landmarks, { id, head }, and how far along that its
       line is. That one is as far as the camera has it whatever the clock says, and there at once with no movement wanted: all of it, or as much as the page has of one with `turns` */
    step(dt, there, dist, calm, halted = false, trail = null) {
      const id = trail ? trail.id : picked;
      /* one that is stopped on its way stays where it is, and goes on from there */
      const soft = bare && !trail && !calm;
      const held = !soft && halted && !calm && !trail && now?.id === id && now.age > 0 && now.age < now.off + now.pace.ends + TOLD;
      const t = held ? 0 : calm || (halted && !soft) ? 99 : dt;
      if (id !== want || plain !== (bare && !trail)) {
        want = id;
        plain = bare && !trail;
        asked = 0;
      }
      const wanted = () => now.id === want && now.bare === plain;
      asked += t;
      if (now?.bare && plain && !wanted() && route(want)) part();
      if (now) now.on = Math.max(0, Math.min(1, now.on + ((wanted() ? 1 : -1) * (held ? dt : t)) / (now.bare ? FADE : GOING)));
      const follows = trail && !calm && now?.id === trail.id;
      /* back where it set out from it begins again */
      if (now && (!now.on || (follows && trail.head < now.head - 1))) end();
      if (!now && route(want)) {
        begin(want, trail);
        if (plain) now.on = Math.min(1, t / FADE);
      }
      if (old) old.on -= t / FADE;
      if (old?.on <= 0) forget();
      for (const o of past) o.visible = !!old && there > 0;
      gone.on.value = old ? smooth(0, 1, old.on) * there : 0;
      for (const o of lines) o.visible = !now || ((now.bare || now.age > now.off) && there > 0);
      for (const o of dashes) o.visible = !now || (!!now.way && now.age > OFF && there > 0);
      trod.y = 0;
      if (!now) return !!old;
      const { long } = now.route;
      const { ends } = now.pace;
      /* the page may have only the first part of one that goes on from there, also with no movement wanted */
      const parts = trail && calm && list[now.id].turns && trail.head < long;
      if (trail && !calm) {
        now.head = trail.head;
        /* the name of the stop that it sets out from does not wait for the camera to go */
        now.age = Math.min(now.age + t * (list[now.id].turns ? SOON : 1), OFF + Math.max(LATER, now.pace.when(trail.head)));
      } else now.age = parts ? OFF + now.pace.when(trail.head) : now.age + t;
      const age = now.age - now.off;
      const drawn = now.pace.at(age) / long;
      const px = (2 * Math.tan((cam.fov * Math.PI) / 360)) / size().h;
      if (night.value > 0.5 !== !!now.dusk) {
        now.dusk = 1 - now.dusk;
        for (const { o, draw } of pictures()) if (o) Object.assign(o.material.map, { image: draw(), needsUpdate: true });
      }
      u.on.value = (now.bare ? smooth(0, 1, now.on) : now.on) * there;
      u.head.value = drawn * long;
      u.going.value = now.bare ? 0 : 1 - smooth(ends, ends + 0.4, age);
      u.unit.value = dist * px * (phone() ? SLIM : 1);
      if (now.way) {
        const s = now.age - OFF;
        const k = smooth(...COMES, s);
        led.head.value = k * now.way.long;
        led.going.value = 1 - smooth(0, 0.3, s - COMES[1]);
        led.on.value = u.on.value * lerp(1, QUIET, smooth(...NEARS, s));
        leads.set(now.id, smooth(...NEARS, s));
      }
      if (now.train) {
        now.stood ||= t === 99;
        const s = now.age - OFF;
        const near = !now.stood && s > TRAIN.named && s < TRAIN.comes[1] + TRAIN.off;
        if (near !== !!now.called) halts((now.called = near) ? now.id : null);
        leads.set(now.id, smooth(...TRAIN.nears, s));
      }
      if (!calm && !halted) u.now.value += dt;
      trod.set(drawn * (long + ROOM), u.on.value);
      if (now.bare) {
        /* the trees along the one that goes are back up before those along the next make way */
        if (old) trod.set(old.long + ROOM, gone.on.value);
        else trod.y *= smooth(FADE, 2 * FADE, now.age);
        return !wanted() || now.on < 1 || !!old || now.age < 2 * FADE;
      }
      if (!trail) along(drawn * long);
      return stand(held ? dt : t, there, px) || !wanted() || now.on < 1 || (trail && (!calm || parts) ? now.age < OFF : !held && age < ends + TOLD);
    },
    objects: () => [...lines, ...dashes, ...past, ...(now ? pictures().flatMap(({ o }) => o || []) : [])],
    dispose() {
      dead = true;
      end();
      forget();
      for (const o of [...lines, ...dashes, ...past]) {
        o.removeFromParent();
        o.geometry.dispose();
        o.material.dispose();
      }
      lines = dashes = past = [];
    },
  };
}
