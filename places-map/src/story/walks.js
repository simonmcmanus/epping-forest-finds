/* One walk at a time, as a line that lies on the land along its own streets and paths. It draws itself from its start to its end,
   with its badge and its name where it sets out, and a numbered pin at each of its stops as it comes by, out of which springs the name
   of that. At each tree by it that pays a coin that comes up. The trees that stand in its way make room for it (story.js) */
import * as T from 'three';
import { COLOURS, badgeOver, broken, footed, laid, onLand, paced, parted, over as crossed, passing, poured, signed, stretches, strewn, under } from './walk-lines.js';
import { ROUTE } from './hunt.js';
import { LOOK, picture as load } from './signs.js';
import { clamp, lerp, smooth, xy } from '../util.js';

/* the badges' sheet: this many across, each this large */
const ACROSS = 5;
const BADGE = 96;
/* and as large in the picture that has them all beside each other */
const CELL = 192;
/* how large the badge is on the screen, and a pin on a wide one and on a phone, and the beer that stands over a pub's */
export const SIGN = 56;
export const PIN = [32, 37];
export const BEER = [24, 24];
/* and the card with the coin of a tree and what it is worth, [wide, high], with the same edge round it as a name's has */
export const COIN = [41, 22];
/* and how tall the painted landmark is that a walk sets out from */
export const HALL = [84, 60];
/* and what "You" takes there with its bubble (you.js), [wide, high] */
export const YOU = [49, 62];
/* in seconds: the walk before goes, the camera is nearly there and its name comes, and the line sets out (`paced`). A stop's name comes just after
   its pin, one that has to give way goes back into it, and so long after the last of them all is told */
const GOING = 0.25;
const WAIT = 0.5;
const OFF = 0.5;
const POP = 0.42;
const LATER = 0.1;
const BACK = 0.24;
const TOLD = 1;
/* Before a walk that has a way to it from a station sets out, the app's dashes come from there to where it begins, from so long after `OFF` until so long, and the
   walk's own line sets out after `LEADS`. Its first stop is read while the camera goes from all of that way to the walk (`stops.js`), and the dashes are then so quiet */
const COMES = [0.05, 1.95];
const LEADS = 2.3;
const NEARS = [2.1, 3.7];
const QUIET = 0.72;
/* The pin that the line has just come to is so much larger than the others for as long as it is the newest, and once it is up it pulses twice, each time by so
   much more and for so long */
const NEWEST = 0.28;
const PULSE = 0.24;
const BEAT = 0.36;
const UP = 0.34;
/* Where the line waits for something to be read, the pin then breathes until that goes on: so much larger, and so many times */
const BREATH = 0.13;
const BREATHS = 2;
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
/* The names' letters, in pixels, on a wide screen and on a phone, those of the stops and that of the walk. Their pictures are drawn so many times as large */
const LETTERS = [[17, 16.5], [21, 19]];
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
/* a name on its card: a walk's own is in its colour, and a stop's as the towns' are */
function plate({ box: [l, t, r, b], words, lines }, px, colour, dusk, own) {
  const [w, h] = [r - l, b - t];
  const c = Object.assign(document.createElement('canvas'), { width: Math.ceil((w + 2 * EDGES) * FINE), height: Math.ceil((h + 2 * EDGES) * FINE) });
  const g = c.getContext('2d');
  g.scale(FINE, FINE);
  g.shadowColor = 'rgba(10,20,5,.5)';
  g.shadowBlur = 4 * FINE;
  g.shadowOffsetY = FINE;
  g.fillStyle = own ? shade(colour, dusk) : LOOK[dusk][0];
  g.beginPath();
  g.roundRect(EDGES, EDGES, w, h, Math.min(h / 2, 15));
  g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = own ? CREAM : shade(colour, dusk);
  g.lineWidth = own ? 2 : 1.5;
  g.stroke();
  g.fillStyle = own ? CREAM : LOOK[dusk][1];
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
  fragmentShader: `uniform float on,share,head,going,unit,now,night,dashed;uniform vec3 ink,dusky;varying vec3 at;varying vec2 ends;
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
          float f=mod(at.y/unit,${dec(DASHES.apart)})-${dec(DASHES.long / 2)},g=abs(f>${dec(DASHES.apart / 2)}?f-${dec(DASHES.apart)}:f);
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

/* `settled(id)`: where that walk will be on the screen (story.js). `reached(id, n, been)` is told which stop the line of walk `id` has come to, by its place
   among the walk's stops, and all those where it has `been`, and then by which of its trees that pay a coin, and the one that it is at just now, or null.
   `n` is null too as it sets out and once all of it is told. `comes(id, far)`: how far the line is among all of these, 1.5 half way from the second to the third */
export function walks({ W, scene, base, night, changed, cam, size, phone, settled = () => null, reached = () => {}, comes = () => {} }) {
  let list = [];
  const extra = {};
  const routes = new Map();
  let picked = -1;
  /* the page shows each stop of it as the line comes there (`paced`) */
  let reads = false;
  /* and waits at so many of its trees, whose box the page opens */
  let most = Infinity;
  /* that, or the way to the cows */
  let want = -1;
  /* seconds since that one was asked for */
  let asked = 0;
  /* the walk that there is: { id, route, pace, by, age, on, dusk, marks, beers, coins, plates, told }, with a mark for each of its pins and then one for its badge, a beer for
     each of its pubs, a coin for each tree that pays one, a plate for each name and then one for its own, and how many of its stops and trees it has come to */
  let now = null;
  let sheet = null;
  let lines = [];
  /* what the lines have to draw while there is no walk: nothing that can be seen, only so that their shader is there before the first */
  const nothing = ribbon({ runs: [] }).setAttribute('position', new T.Float32BufferAttribute(3, 3));
  let dead = false;
  /* the way to each walk from its station, laid as a walk is, and how much of the way from all of that to the walk itself the camera has come */
  const ways = new Map();
  const leads = new Map();
  let dashes = [];
  const u = { ink: { value: new T.Color() }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, unit: { value: 0.03 }, now: { value: 0 }, night, dashed: { value: 0 }, dusky: { value: new T.Color() } };
  const led = { ...u, ink: { value: new T.Color(ROUTE[0]) }, dusky: { value: new T.Color(ROUTE[1]) }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, dashed: { value: 1 } };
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
  /* The badges, in one picture, which is large: only once the reader comes near to the walks, and again if it did not come */
  let coming = null;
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
    if (coming) return;
    coming = new Image();
    coming.src = `${base}walk-badges.webp`;
    coming.decode().then(
      () => {
        if (dead) return;
        sheet = coming;
        if (now) badge();
        changed();
      },
      () => {
        coming = null;
      },
    );
  }
  function badge() {
    const { id, route: { start } } = now;
    if (!sheet || !start) return;
    const n = list[id].badge ?? id;
    const draw = () => {
      const [c, g] = canvas(BADGE + 8);
      g.drawImage(sheet, (n % ACROSS) * CELL, 0, CELL, CELL, 4, 2, BADGE, BADGE);
      return c;
    };
    now.marks.push({ at: start, t: 0, order: 40, what: 'badge', draw, age: 0 });
    now.seen = null;
  }
  function begin(id, trail) {
    const { colour } = list[id];
    const it = { id, route: route(id), by: passing(route(id)), age: asked - WAIT, on: 1, dusk: night.value > 0.5 ? 1 : 0, told: 0, plates: [], plan: null, seen: null, head: 0 };
    it.way = trail ? null : wayTo(id);
    it.off = OFF + (it.way ? LEADS : 0);
    it.reads = reads && !trail;
    it.most = most;
    it.pace = paced(it.route, it.reads, it.most);
    it.marks = it.route.pins.map(({ at, n, reads: secs }, i) => ({ at, t: it.off + it.pace.calls[it.route.calls.findIndex(([k]) => k === i)], order: 60 - n, what: `pin ${n}`, draw: () => pin(n, colour, it.dusk), age: 0, near: 0, beat: 0, secs }));
    it.beers = it.route.pins.flatMap(({ at, n, pub }, i) => (pub ? [{ i, at, order: 62, what: `beer ${n}`, draw: pint }] : []));
    it.coins = it.route.trees.map(({ at, i }, n) => ({ at, t: it.off + it.pace.trees[n], order: 63, what: `coin ${i + 1}`, draw: () => purse(coin, colour, it.dusk) }));
    now = it;
    reached(id, null, [], []);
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
    badge();
  }
  const pint = () => {
    const [c, g] = canvas(BADGE + 8);
    g.drawImage(beer, 4, 2, BADGE, BADGE);
    return c;
  };
  const pictures = () => [...now.marks, ...now.beers, ...now.coins, ...now.plates];
  function end() {
    if (!now) return;
    for (const o of [...lines, ...dashes]) {
      o.geometry.dispose();
      o.geometry = nothing;
    }
    for (const { o } of pictures()) drop(o);
    now = null;
  }
  function drop(o) {
    if (!o) return;
    o.removeFromParent();
    o.material.map.dispose();
    o.material.dispose();
  }
  /* the badge stands over the first pin where that is there too */
  const badged = () => now.marks.length > now.route.pins.length && now.route.pins[0]?.n === 1;
  /* the pins step aside from one another, and from the badge. Pubs leave room for their beers */
  const apart = (on, wide) => parted(footed(now.route, on, wide), wide + (now.beers.length ? CROWD : 2), ...(badged() ? [badgeOver(now.route, SIGN, wide), (SIGN + wide) / 2 + 2] : []));
  /* where every name goes, worked out from where the camera will be. Those that are up already are made anew when the screen changes */
  function name() {
    const seen = settled(now.id);
    if (!seen || seen === now.seen) return;
    const { route: { runs, pins, calls, trees, start }, plates } = now;
    const small = phone() ? 1 : 0;
    const wide = PIN[small];
    const low = clamp((seen.room[3] - seen.room[1]) / ROOMY, LOW, 1);
    const g = document.createElement('canvas').getContext('2d');
    const room = (text, own) => {
      const px = LETTERS[own][small] * low;
      g.font = lettering(px);
      /* the same few words are asked for again and again */
      const known = new Map();
      const long = (v) => known.get(v) ?? known.set(v, g.measureText(v).width).get(v);
      return [1, 2, 3].slice(0, text.split(' ').length).map((n) => {
        const lines = broken(text, n, long);
        return [Math.max(...lines.map(long)), (lines.length - 1) * px * TALL + px + 12, lines];
      });
    };
    const at = apart(pins.map((p) => seen.on(...p.at)), wide);
    const over = badgeOver(now.route, SIGN, wide);
    const from = start && now.marks.length > pins.length ? (pins[0]?.n === 1 ? at[0] : seen.on(...start)) : null;
    const badge = from && [from[0] + over[0], from[1] + over[1]];
    const pint = BEER[small];
    /* the landmark that it sets out from is not covered either */
    const hall = now.route.hall && [seen.on(...start), HALL[small]];
    const blocks = hall ? [[hall[0][0] - hall[1] * 0.4, hall[0][1] - hall[1], hall[0][0] + hall[1] * 0.4, hall[0][1]]] : [];
    /* nor is "You" at the station */
    if (now.way) {
      const [x, y] = seen.on(...now.way.runs[0][0]);
      blocks.push([x - YOU[0] / 2, y - YOU[1], x + YOU[0] / 2, y + 8]);
    }
    const names = pins.map((p) => room(p.name, 0));
    const title = room(list[now.id].name, 1);
    const flat = runs.flat();
    const every = Math.max(1, Math.floor(flat.length / 60));
    /* the names leave the beers room, and those then go where the names have left it */
    const pour = (boxes) => poured(at, pins.map((p) => p.pub), wide, pint, badge ? [[...badge, SIGN]] : [], boxes, 1 + NEWEST);
    const rounds = pour().flatMap((o, i) => (o ? [[at[i][0] + o[0], at[i][1] + o[1], pint]] : []));
    const places = trees.map((c) => seen.on(...c.at));
    const plan = signed({ pins: at, badge, pin: wide, sign: SIGN, way: flat.filter((_, i) => i % every === 0).map(([x, y]) => seen.on(x, y)), room: seen.room, calls: calls.map(([i]) => i), names, title, rounds, blocks, spots: places });
    const [written, own] = [plan.names.map((o) => o.box), plan.title ? [plan.title.box] : []];
    const pours = pour([...written, ...own]);
    /* the coins go last, wherever there is room by their trees. The newest pin is larger */
    const strews = strewn(places, COIN, {
      rounds: [...at.map((p) => [...p, wide * (1 + NEWEST)]), ...(badge ? [[...badge, SIGN]] : []), ...pours.flatMap((o, i) => (o ? [[at[i][0] + o[0], at[i][1] + o[1], pint]] : []))],
      boxes: [...blocks, ...own], names: written, room: seen.room,
    });
    const cards = strews.map(([x, y], i) => [places[i][0] + x - COIN[0] / 2, places[i][1] + y - COIN[1] / 2, places[i][0] + x + COIN[0] / 2, places[i][1] + y + COIN[1] / 2]);
    /* a name that a beer, a coin or another pin still has to stand on is only a number once that is there, as one that a newer name would lie over is */
    const hidden = (i, n) => n >= 0 && n !== i && under(plan.names[i].box, at[n], wide / 2 - 4);
    const bare = (up, come) => up.filter((i) => i === come.at(-1) || !cards.some((c) => crossed(plan.names[i].box, c, -2)) && !come.some((n) => hidden(i, n)) && !come.some((n) => pours[n] && [1, 1 + NEWEST].some((k) => under(plan.names[i].box, [at[n][0] + pours[n][0] * k, at[n][1] + pours[n][1] * k], pint / 2 - 2))));
    const order = calls.map(([i]) => i);
    now.plan = { ...plan, pours, strews, after: plan.after.map((up, n) => bare(up, order.slice(0, n + 1))), whole: bare(plan.whole, [...order, -1]) };
    now.seen = seen;
    const { colour } = list[now.id];
    for (const { o } of plates) drop(o);
    const put = (spot, mark, sizes, own, what, k = 0) => {
      const it = { ...spot, lines: sizes[spot.lines - 1][2] };
      return { spot: it, mark, what, k, order: own ? 34 : 32, draw: () => plate(it, LETTERS[own][small] * low, colour, now.dusk, own) };
    };
    now.plates = now.plan.names.map((spot, i) => put(spot, at[i], names[i], 0, pins[i].name, plates[i]?.k));
    if (badge) now.plates.push(Object.assign(put(now.plan.title, badge, title, 1, list[now.id].name, plates[pins.length]?.k), { own: true }));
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
    const { pins, calls, start } = now.route;
    const place = ([x, y]) => {
      V.set(x, HIGH, y).project(cam);
      return [((V.x + 1) / 2) * w, ((1 - V.y) / 2) * h];
    };
    const on = pins.map(({ at }) => place(at));
    const over = badgeOver(now.route, SIGN, wide);
    const put = apart(on, wide);
    const age = now.age - now.off;
    const all = age >= now.pace.ends + TOLD;
    const come = now.pace.calls.filter((t) => age >= t).length;
    const by = now.pace.trees.filter((t) => age >= t).length;
    /* the tree that the line has come to since its last stop */
    const tree = by && (!come || now.pace.trees[by - 1] > now.pace.calls[come - 1]) ? now.route.trees[by - 1].i : null;
    /* the pin of the last stop stays the newest as the line goes by a tree that it does not wait at */
    const waited = Math.min(by, now.most);
    const newest = all || !come || (now.reads && waited && now.pace.trees[waited - 1] > now.pace.calls[come - 1]) ? -1 : calls[come - 1][0];
    const tell = (n, ...at) => reached(now.id, n, calls.slice(0, come).map(([i]) => pins[i].n - 1), now.route.trees.slice(0, by).map(({ i }) => i), ...at);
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
    const lead = badged() ? aside(0) : [0, 0];
    let busy = false;
    const leans = [lead[0] + over[0], lead[1] + over[1]];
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
      if (i >= pins.length) {
        m.o.material.color.setScalar(1 - 0.25 * night.value);
        const full = (SIGN * (BADGE + 8)) / BADGE;
        return show(m, spring(m.age / POP), [full, full], [leans[0], leans[1] + 2]);
      }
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
      const full = (BEER[phone() ? 1 : 0] * (BADGE + 8)) / BADGE;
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
    const { plan } = now;
    const called = !plan ? [] : all ? plan.whole : plan.after[now.pace.calls.filter((t) => age >= t + LATER).length - 1] || [];
    now.plates.forEach((m, i) => {
      const up = m.own ? now.age > LATER : called.includes(i);
      if (!up && !m.k) return;
      m.k = Math.max(0, Math.min(1, m.k + (up ? dt / POP : -dt / BACK)));
      busy ||= m.k !== (up ? 1 : 0);
      if (!m.k) {
        /* one that was made anew as it went has no picture yet */
        if (m.o) m.o.visible = false;
        return;
      }
      m.o ||= picture({ ...m, at: m.own ? now.route.start : pins[i].at });
      m.o.renderOrder = !m.own && i === newest ? 33 : m.order;
      const [l, t, r, b] = m.spot.box;
      const [x, y] = m.own ? leans : aside(i);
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
    scene.add(...lines, ...dashes);
  }

  return {
    /* how far along the walk the trees have made way, and how much of it there is */
    trod,
    route,
    /* the way to walk `id` from its station, or null, and how much of the way from all of that to the walk itself the camera is to be: 1 for one with none */
    way: wayTo,
    lead: (id) => (wayTo(id) ? leads.get(id) || 0 : 1),
    /* how far along it the walk that is there comes by a tree, or null with none */
    get by() {
      return now?.by || null;
    },
    /* The page's walks, once: each is told if some of it is on this land, if it sets out there, and its colour */
    take(all) {
      list = Object.assign([...all], extra);
      ways.clear();
      all.forEach((w, i) => Object.assign(w, { shown: stretches(W, w.line).length > 0, near: !!(w.at && onLand(W, xy(...w.at))), colour: COLOURS[i % COLOURS.length] }));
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
    /* how many seconds it is from then until all of that walk is told, or null with none of it on the land. `how`: { reads, trees: at how many of its trees the line waits } */
    pick(id, how = {}) {
      /* the one that the camera leaves is seen as it was until then */
      if (id !== picked) for (const known of [...leads.keys()]) if (known !== picked) leads.delete(known);
      if (id !== picked) leads.delete(id);
      [picked, reads, most] = [id, !!how.reads, how.trees ?? Infinity];
      const there = route(id);
      return there && WAIT + OFF + (wayTo(id) ? LEADS : 0) + paced(there, reads, most).ends + TOLD;
    },
    /* `dist`: how far off the camera is. True while something of it is on its way. With no movement wanted, or for as long as the reader has stopped it
       (`halted`), a walk is all there and told to its end at once. `trail`: the way to the cows that the camera goes along, { id, head }, and how far along that its line is. That one
       is as far as the camera has it whatever the clock says, and all there only with no movement wanted */
    step(dt, there, dist, calm, halted = false, trail = null) {
      const id = trail ? trail.id : picked;
      /* one that is stopped on its way stays where it is, and goes on from there */
      const held = halted && !calm && !trail && now?.id === id && now.age > 0 && now.age < now.off + now.pace.ends + TOLD;
      const t = held ? 0 : calm || halted ? 99 : dt;
      if (id !== want) {
        want = id;
        asked = 0;
      }
      asked += t;
      if (now) now.on = Math.max(0, Math.min(1, now.on + ((now.id === want ? 1 : -1) * (held ? dt : t)) / GOING));
      const follows = trail && !calm && now?.id === trail.id;
      /* back where it set out from it begins again */
      if (now && (!now.on || (follows && trail.head < now.head - 1))) end();
      if (!now && route(want)) begin(want, trail);
      for (const o of lines) o.visible = !now || (now.age > now.off && there > 0);
      for (const o of dashes) o.visible = !now || (!!now.way && now.age > OFF && there > 0);
      trod.y = 0;
      if (!now) return false;
      const { long } = now.route;
      const { ends } = now.pace;
      if (trail && !calm) {
        now.head = trail.head;
        /* the name of the stop that it sets out from does not wait for the camera to go */
        now.age = Math.min(now.age + t, OFF + Math.max(2 * LATER, now.pace.when(trail.head)));
      } else now.age += t;
      const age = now.age - now.off;
      const drawn = now.pace.at(age) / long;
      const px = (2 * Math.tan((cam.fov * Math.PI) / 360)) / size().h;
      if (night.value > 0.5 !== !!now.dusk) {
        now.dusk = 1 - now.dusk;
        for (const { o, draw } of pictures()) if (o) Object.assign(o.material.map, { image: draw(), needsUpdate: true });
      }
      u.on.value = now.on * there;
      u.head.value = drawn * long;
      u.going.value = 1 - smooth(ends, ends + 0.4, age);
      u.unit.value = dist * px * (phone() ? SLIM : 1);
      if (now.way) {
        const s = now.age - OFF;
        const k = smooth(...COMES, s);
        led.head.value = k * now.way.long;
        led.going.value = 1 - smooth(0, 0.3, s - COMES[1]);
        led.on.value = u.on.value * lerp(1, QUIET, smooth(...NEARS, s));
        leads.set(now.id, smooth(...NEARS, s));
      }
      if (!calm && !halted) u.now.value += dt;
      trod.set(drawn * (long + ROOM), u.on.value);
      if (!trail) along(drawn * long);
      return stand(held ? dt : t, there, px) || now.id !== want || now.on < 1 || (trail && !calm ? now.age < OFF : !held && age < ends + TOLD);
    },
    objects: () => [...lines, ...dashes, ...(now ? pictures().flatMap(({ o }) => o || []) : [])],
    dispose() {
      dead = true;
      end();
      for (const o of [...lines, ...dashes]) {
        o.removeFromParent();
        o.geometry.dispose();
        o.material.dispose();
      }
      lines = dashes = [];
    },
  };
}
