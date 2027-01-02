/* The 3D map itself: one scene, one camera, and what a pointer does to them. index.js starts it and runs its frames.
   It shows the whole forest, or one town raised by itself (`up`), and from either can go down into the app's own map
   (dive.js). Each is made when a screen asks for it, in
   short pieces, so the page never stops: a town's page does not make the forest behind it. */
import STATION_SITES from '../data/station-sites.json' with { type: 'json' };
import * as T from 'three';
import { GUARD, extension, landOf, shownOf, windowOf, wrapped } from './patch.js';
import SIZES from 'places-map:pictures';
import { DEPTH, GW, GH, PAD, YAW, CAR, BED } from './constants.js';
import { OPENING, S } from './settings.js';
import { buildWorld } from './world.js';
import { groveAt, groveScales } from './groves.js';
import { adjust, facing, seat } from './buildings.js';
import { herdKey, herds } from './cows.js';
import { meadows } from './meadows.js';
import { CENTRE as PADDOCK_CENTRE, makePaddock, paddockVisible } from './paddock.js';
import { CAB_START, cabPose, cabVisible, makeLocalCab } from './local-cab.js';
import { brushes, cliffPaint, ground } from './ground.js';
import { ENTIRE } from './landmark-detail.js';
import { mainShapeWanted, standsOverForest } from './monuments.js';
import { sheet as platform, SHOWN } from './platforms.js';
import { under as yardsUnder } from './sidings.js';
import { pose, shadow, shapeBox, shapeSheet, solid, swing, unshape, spread as spreadOf } from './shaped.js';
import { AHEAD } from './fountains.js';
import { country, HAZE, lands, lights, nowhere, pasture, standing, building, rustle, footing } from './scenery.js';
import { behindPanel } from './behind.js';
import { fades, leaving, toLondon } from './ends.js';
import { skyline } from './london.js';
import { railway } from './rails.js';
import { HOLD, LEAD as WARNING, barriers, barriersDown, cuttings, decksOn, goUnder } from './bridges.js';
import { banksOn } from './cutting.js';
import { seams } from './seams.js';
import { gold } from './gold.js';
import { GONE } from './pace.js';
import { trains } from './trains.js';
import { busAt, shownAs } from './buses.js';
import { lineOf, targetsFor, trainAt } from './live.js';
import { busfleet } from './busfleet.js';
import { youMarker } from './you.js';
import { dives, routeTravelTime, routePoint, routeAnchorPose } from './dive.js';
import { hands } from './hands.js';
import { nearness as givenWay, thinned, worthDrawing } from './wayside.js';
import { changed as otherWay, guide, headed, middleOf, outline as rounds } from './guide.js';
import { between, births, come, fromSouth, LAND, MARK, STANDS, sighted, lively, spring } from './opening.js';
import { font, inside, names } from './names.js';
import { nextMarkers, NEXT_GONE, NEXT_BACK, NEXT_GONE_PINS, NEXT_BACK_PINS } from './next.js';
import { grown, pushed, sides, turned, away, wider } from './beside.js';
import * as spots from './spots.js';
import { METRE } from './plan.js';
import { details } from './detail.js';
import { story } from 'places-map:story';
import * as stature from './stature.js';
import { held as heldOff, middle as drawnMiddle, roadPosition } from './frontage.js';
import { TOWN_POP, SHAPE_SIZE } from './stature.js';
import { shore } from './shore.js';
import SHAPES from 'places-map:shapes';
import { KX, atMost, clamp, cnv, distLine, ease, inHull, inPoly, lerp, lonLat, noise, rnd, shift, smooth, texture, xy } from './util.js';
import { inView as drawnWithin } from './cutouts.js';

/* the fade on and off where there is no move to carry the change, in seconds */
const FADE = 0.3;
/* the size that monuments, cows and trees draw in to on the way into the app's map, in pixels: [phone, wider] */
const MONUMENT = [25, 38];
const COW = [17, 30];
const TREE = [11, 15, 40];
/* how tall most cows are, in map units */
const COW_TALL = 2.35;
/* ms between frames: 0 is every one the display has. At rest half are enough */
const REST = 33;
/* how long after everything has come to rest it still paints while the movement is stopped, in ms */
const SETTLED = 1500;
/* ms between frames while only the live buses move: the rest of the map is asleep */
const DRIVEN = 500;
/* for this long after the last sign of the reader, in ms: then nothing is drawn until the reader is back */
const DRIVING = 720000;
/* the longest step a train takes at once, in s */
const STEP = 0.12;
/* With no sign of the reader for this long (ms) the scenery falls asleep: its trains, cows, wind and waves slow to a stop, over DOZE
   seconds, and nothing is drawn. Not while a bus is picked and the page is in view: that one is being watched. Nor while the reader has
   a hand on the map. The homepage's story, which is read more than it is touched, has longer (STORY_AWAKE) */
const AWAKE = 10000;
const STORY_AWAKE = 120000;
/* with directions open it falls asleep so soon after the walker and the phone were last still moving (ms) */
const HALTED = 4000;
const DOZE = 0.5;
/* with no more than this many pixels of it showing, it stands still */
const STRIP = 40;
/* how long the app's map is up before the memory that only the 3D view needs goes back */
const RELEASE = 15000;
/* pixels to a map unit in the ground painting: sharp in the forest, and a small one that is kept all the time.
   The sharp one comes up through the small one over this long, in seconds */
const GROUND = stature.PAINTED.map((p) => p.scale);
/* how much of a picture goes onto the graphics card at a time, in rows of pixels */
const STRIPS = 260;
const GROUND_SMALL = 5;
const GROUND_TOWN = [26, 44];
const SHARPEN = 0.4;
/* One town by itself. The camera takes this long to go in on it and to come back, and each of the other towns this long
   to sink into the ground or to come up out of it, the further off the later (`RIPPLE`, ms a map unit, going and coming;
   those within BESIDE units come up at once). All in seconds but those */
const INTO = 0.95;
/* How much of the clear part of the map a raised town takes across and down. On a phone (narrower than this) it comes closer: the rim of
   its land may go a little off the sides, never its painted buildings, which keep within so much of it. js/places-town-still.js has the same */
const TOWN_FILLS = [0.95, 0.94];
/* A phone's town has its far edge at the top of the part, under `pins` pixels of room, and the foot of its land goes behind the panel: as near as
   its width allows (`fills[0]`), its painted buildings all in the part, and no more than `fills[1]` of the part's height taken */
const PHONE_TOWN = { under: 600, fills: [1.14, 1.45], painted: [0.96, 0.98], pins: 22 };
const BACK = 0.76;
const SINK = 0.42;
const RISE = 0.2;
const RIPPLE = [2.4, 1.9];
const BESIDE = 26;
/* a pointer is clearly inside another town this many pixels in from its edge */
const CLEARLY = 6;
/* a building goes over the railway in this long */
const HOP = 0.3;
/* back to all of it from wherever the reader has gone */
const HOME = 0.7;
/* nearer to a group of the app's pins, which then take up this share of the width and height that no panel covers */
const NEARER = 0.6;
const PARTED = [0.62, 0.5];
/* and on, by this much nearer at a time, until they stand as groups and pins enough, this far in from the sides of the clear part */
const NEARER_STEP = 0.85;
const FROM_SIDES = 30;
/* and no further off than this many times what the town rests at, to have them all in */
const WIDER = 1.5;
/* A group of more places than this, as a wood's trees are, is come nearer to where they stand thickest, this many times nearer at the most
   and in this long: all of it in sight would hardly be nearer at all */
const CROWD = 40;
const CROWDED = 2.8;
const CROWD_TIME = 0.75;
/* how far such a pin stands up from its place, in pixels of the page */
const PIN = 48;
/* a cow whose page is open stays where she stands until her herd puts her further off than this, in map units: 170 m */
const MOVED = 1.5;
/* and she is drawn this much larger than the others, to be seen under it */
const CHOSEN = 2;
/* A raised town has this much more room above its land than its margin, with pins on it or not, so that it need not move when they come: a group with
   its number on it stands up 52 pixels from its place. No more than this share of the height that no panel covers */
const PINS = [43, 0.17];
/* Down to one place in the raised town: this much of its land across the clear part of the screen, in map units, [phone, wider], and how
   long the way takes, to it and back, or along the ground from one to the next for each screen of it. A landmark of the town is seen
   whole, with no more than this share of the height that is clear */
const SPOT = [3.2, 5];
/* and with no way there to show, the place itself is what is looked at, from this much nearer */
const LOOKING = [1.35, 2.4];
/* Its painted building keeps the size it has among the others, or it would stand over the road beside it: the camera comes nearer instead, for the
   building to stand this share of the clear part high, though no wider than LOOKED_WIDE of it and no more than LOOKED_MOST times nearer, [phone,
   wider]. A tree is come nearer to as well, this much land across the clear part */
const LOOKED = 0.36;
const LOOKED_WIDE = 0.7;
const LOOKED_MOST = [1.8, 3];
const LOOKING_TREE = [0.75, 1.4];
const VISIT = 0.85;
const ALONG = [0.7, 0.12, 1.1];
const WHOLE = 0.5;
/* With directions to it, all of the way there is in view (guide.js): "You" stands this far up from its point, and this share of the shorter side
   and so many pixels stay clear at the edges, which with the 8 of `area` is the 2D map's own margin. A reader who is not on this land has the end
   of the way, as far as this from the place, seen from no more than so many times further off than the place alone */
const YOU_TALL = 50;
const CLEAR = [0.06, 4];
const REACH = [2.6, 2];
/* the way over the whole forest is seen from no more than so many times further off than the forest by itself */
const WIDEST = 1.6;
/* directions, or a compass, that come once it is there, or a finger that only held the map: the view goes to where it should be in this long */
const TURN_IN = 0.7;
/* while the map turns with the reader, how often the ground is looked at again, in ms */
/* ms a building whose painting is here waits for its bushes and its shape */
const DRESSING = 1500;
const LOOK = 700;
/* how far they go down: out of sight with whatever stands on them */
const DOWN = DEPTH + 1.4;
/* on the way into the app's map: what is left of the height of a town's houses once it has fallen, so that the ground is not empty before it melts */
const ROOFS = 0.05;
/* From close to only a thin lip of the land's cut edge is seen, about this many pixels of the page high: [phone, wider], and how many times nearer
   than a town by itself rests that is so from */
const LIP = [27, 28];
const THIN = 2.5;
/* and where the land lies as the opening begins: level with the country round it */
const FLAT = -DEPTH + 0.05;
/* the names take this long to go or come */
const CHANGE = 0.35;
/* As near as it goes, a map unit takes this many pixels: a house is then about as large as a fingertip. Nearer the camera leans lower, to this at the nearest; a reader can tilt it as low and as high as these, the lowest for
   the furthest off and the nearest */
const NEAREST = [304, 368];
const LEAN = (39 * Math.PI) / 180;
const LOW = [0.6, 0.34];
const HIGH = 1.32;
/* seen from nearer than this share of the way off the whole forest is, a building or a real cow is what a tap is for */
const CLOSE = 0.62;
/* It has been still for this long before what is in view is made finer, in ms. The ground close to is painted at no more
   than this many pixels a map unit, and this many in all: [phone, wider]. At most this many buildings are kept large */
const PAUSE = 180;
/* The ground close to does not wait as long: it is seen to from this long after a hand or a move has let go, in ms */
const SETTLE = 60;
/* A painting of the ground close to is moved on ahead of a move when the view comes this near to its edge, against its own size, and at
   rest this near. It is painted in pieces of about this many pixels, and a whole new one comes up over this long, in seconds */
const LEAD = 0.04;
const PIECE = 2.5e5;
/* In a move it is painted on in slabs no deeper than this, in pixels of the painting, and it is not put back round the view until this long
   after letting go, in ms: a second move the same way finds it ahead */
const SLAB = 220;
const RECENTRE = 500;
/* The texture of the ground close to is so much longer each way than what is painted on it first, which a move paints ahead into: about
   a fifth more memory, at the same grain */
const ROOMY = 1.095;
const COMING = 0.2;
/* While it is zoomed in, a new painting is begun once it would be this much finer than the one that is up. Before it is known where the
   zoom ends, each is of the view as it will be in this many seconds, with no more than this many pixels so that it is soon there */
const WORTH = 1.4;
const STEP_PIXELS = 5e5;
const SOONER = 0.2;
/* One of those that has kept the device busy this many milliseconds would be behind the zoom for good, and is given up. One only just begun
   gives way to where the zoom ends, and with the fingers up it has this many milliseconds of each frame */
const LATE = 150;
/* And none is made while the last painting of a town or of the ground close to kept the device busy for longer than this, in milliseconds to
   the million pixels, or a step was given up: each would be late, and be paid for in frames. The next quick one allows them again */
const TARDY = 230;
const BEGUN = 150;
const HURRY = 8;
/* What is painted on the way to it has this much more all round it than is in view there, and so much more towards the camera, against how far off
   that is: it is seen from further back until then. It goes over into the ground round it along this much of each side. It may be a little coarser for that */
const EARLY = [0.2, 0.25];
const EDGE = [0.03, 0.12];
const COARSER = [0.9, 0.7];
const FINEST = 640;
const PATCH = [2.4e6, 5e6];
/* The ground round the middle of the view and in front of it is then painted once more at the grain of the screen itself, up to this, with this
   many pixels in all, where that is so much finer. It begins this far down the clear part of the screen */
const SHARPEST = 1400;
const SPOTTED = [2e6, 4e6];
const FINER = 1.3;
const FROM = 0.3;
const LARGE = 6;
/* Towns that have their real streets and houses at one time: [phone, wider]. They come up over this long, in seconds, once
   they are there */
const DETAILED = [5, 6];
const COME = 0.75;
/* while the forest rests, so many towns are made ready before they are asked for (phone, wider), this many ms after it has come to rest */
const READY = [3, 4];
const SOON = 1500;
/* and this long before it is asked again, where the connection or the device said no, or a town's file could not be had */
const LATER = 10000;
/* and the live trees that a wood has from far off take at least this long to draw in to the size of the town's own */
const LINGER = 1.3;
/* A town that comes up out of the app's map leaps up this long after the camera has set off, in milliseconds, so that it is seen from the side by
   then, with this much of a kick to its land: well past its height, and back */
const LEAP = 150;
const LEAP_KICK = 150;
/* the kick a landmark of a town by itself gets as the town opens */
const TOWN_KICK = 7;
/* sets a building going on its spring, as much as it bounces (buildings.js) */
const nudge = (m, by) => (m.speed += by * m.bounce);
/* how dark the shadow at the foot of a building is */
const SHADE = 0.45;
/* the camera's tilt over one town: lower than over the forest, so its buildings stand tall */
const TOWN_TILT = (44 * Math.PI) / 180;
/* room for the trees at its edges */
const TREETOP = 3;
/* the opening waits this long at most for the graphics card to be ready for it, in ms */
const CAUGHT_UP = 8000;

const ignore = () => {};
/* what was being painted is no longer what is in view */
const STALE = new Error('Seen from somewhere else now');

export function start({ host, R, canvas, over, art, size, turn, wake, adjusted = new Map() }) {
  const W = buildWorld();
  /* nor does a house or a tree of a town stand on a road's bridge over the line, or just before it (bridges.js) */
  cuttings(W);
  W.carve = { value: 0.45 };
  W.flat = 1;
  for (const t of W.towns) (t.under ||= []).push(...decksOn(t.poly), ...banksOn(t));
  /* the owner's own sizes and places for the buildings (buildings.js) */
  adjust(W, adjusted);
  const g = over.getContext('2d');
  /* asked many times a frame, so the reader's setting is only looked up a few times a second */
  let quiet = false;
  let askedAt = -1e9;
  const calm = () => {
    const t = performance.now();
    if (Math.abs(t - askedAt) > 250) {
      askedAt = t;
      quiet = !!host.calm();
    }
    return quiet;
  };
  const phone = () => size().w < 800;
  /* what is kept in memory goes by the device, not by how wide the page is: a phone turned sideways has no more of it */
  const slight = () => phone() || Math.min(window.screen.width, window.screen.height) < 500;
  const budget = () => (slight() ? 0 : 1);
  /* with a finger there is nothing to point with */
  const mouse = window.matchMedia('(hover: hover) and (pointer: fine)');
  const always = () => !mouse.matches;
  const aniso = Math.min(8, R.capabilities.getMaxAnisotropy());
  const night = { value: host.dark() ? 1 : 0 };
  const cutNight = { value: night.value };
  /* the forest's trees give way as it is come nearer to (wayside.js): on the app's map only (not the homepage) */
  const woodsWay = host.guide ? { thin: { value: new T.Vector4(0, 0, 0, 1) } } : undefined;
  const townBy = (slug) => W.towns.find((t) => t.slug === slug) || null;
  for (const t of W.towns) Object.assign(t, { plan: null, fine: null, arrive: 0, near: 0 });

  /* how long nothing has moved but the cows, the trains and the wind, in ms */
  let rested = 0;
  /* when the reader was last here, and how much life the scenery has: 1, or 0 once it is asleep */
  let lastSeen = performance.now();
  let life = 1;
  const rouse = () => (lastSeen = performance.now());
  const watching = () => !!kit?.buses.picked && document.visibilityState === 'visible';
  const asleep = () => !watching() && !grip.busy && performance.now() - lastSeen > (told ? HALTED : tale.on ? STORY_AWAKE : localCab?.group.visible && !calm() ? 45000 : AWAKE);
  /* the clock of the waves, which stands still while the scenery sleeps */
  let beat = 0;
  const changed = () => {
    rested = 0;
    wake();
  };

  /* ---------- the scene ---------- */
  const scene = new T.Scene();
  scene.fog = new T.Fog(HAZE[0], 1, 2);
  const cam = new T.PerspectiveCamera(24, 1, 1, 1400);
  const standardFov = cam.fov;
  const TAN = Math.tan((cam.fov * Math.PI) / 360);
  cam.rotation.order = 'YXZ';
  const probe = cam.clone();
  const groups = W.towns.map(() => new T.Group());
  let paddock = null;
  let localCab = null, cabTime = CAB_START, cabState = null;
  scene.add(...groups);
  const blind = behindPanel(scene);
  /* the last picture left out what the panel hides, and how many shadows at the feet of buildings it drew */
  let masked = false;
  let shadows = 0;
  const links = new T.Group();
  links.visible = false;
  scene.add(links);
  /* `stand` is how much of a town's land is there, 0 once it has sunk away, `out` how far what stands on it has sprung up
     (past 1 and back), and `wait` the ms until they start to change */
  const anim = W.towns.map(() => ({ y: 0, v: 0, dim: 0, glow: 0, top: null, stand: 1, out: 1, speed: 0, rising: false, wait: 0 }));
  /* every building there is now: those of the whole forest, and the pubs and churches of a raised town (`furnish`) */
  let every = W.marks;
  /* a town that is still being made has yet to come up, and so has what is between them */
  const awaited = (t) => !all && !t?.made;
  const heightOf = (t) => groups[t.i].position.y;
  /* A specifically surveyed public landmark outside the raised boundary stays
     on the unraised ground, not several map units above it. Other marks keep
     the group elevation. Use this same plane for drawing, labels and hit tests. */
  const markHeight = (m) => m.exteriorSite ? Math.min(0, heightOf(m.town)) : heightOf(m.town);
  /* the same of the viaducts between them, and how high they are */
  const bridge = { stand: 1, wait: 0, y: 0 };
  const risen = (stand) => smooth(0, 0.75, stand);
  /* how much there is of what stands on a town, and with null of what is between them */
  const things3d = (t) => (t ? anim[t.i].out : risen(bridge.stand)) * (dive.on && (dive.out === null || !t) ? 1 - dive.gone : 1);
  const stands = (t) => Math.min(1, t ? anim[t.i].out : risen(bridge.stand));
  const windy = [];
  const paints = [];
  /* `stale`: some of the land has moved, so its shadows have to be drawn again */
  const blank = new T.DataTexture(new Uint8Array([180, 199, 119, 255]), 1, 1);
  Object.assign(blank, { colorSpace: T.NoColorSpace, needsUpdate: true });
  paints.push(blank);
  const land = { stale: true, full: null, small: null, wanted: false, painting: false, sharp: { map: { value: blank }, share: { value: 0 } } };
  /* a finer painting still of the ground in view, seen close to: `at` is what it covers, at `scale` */
  /* how much of the land's depth is seen, and how near that is (`thinning`) */
  const lip = { value: new T.Vector2(1, 0) };
  const patch = () => ({ map: { value: blank }, box: { value: new T.Vector4(0, 0, 1, 1) }, share: { value: 0 }, come: { value: 0 }, edge: { value: EDGE[0] }, tex: { value: new T.Vector4(0, 0, 1, 1) }, at: null, scale: 0, painting: false });
  /* and `fore` is one of what is looked at in that view */
  const [near, fore] = [patch(), patch()];

  /* the real streets, houses and trees of the towns that are seen from near */
  const close1 = details({ art, groups, locals: W.locals, routes: W.routes.filter((r) => r.trains), base: host.assetBase, night: cutNight, dusk: night, turn, changed, thin: woodsWay, wet: W.inWater, yard: yardsUnder(W) });
  /* back online: what could not be had is asked for again at once */
  window.addEventListener('online', close1.again);

  /* ---------- the cows: where they are now, and the pastures they stand in ---------- */
  const { clearing, stands: fits, chart } = meadows(W);
  let herded = null;
  let herding = false;
  let herdsMissed = false;
  let herdsDue = 0;
  let herdsAt = -1e9;
  let herdsMade = 0;
  const seen = () => herds(host.cows(), host.pastures?.());
  /* the trees that are in a herd's way go, and those of an old one come back */
  function clearFor(list, towns = W.towns) {
    for (const t of towns) {
      const own = list.filter((h) => h.town === t);
      const free = (q, h) => !own.length || fits(own, q.x, q.y, h);
      for (const q of t.wood) {
        q.goal = free(q, q.h) ? 1 : 0;
        if (!fade) q.up = q.goal;
      }
      if (t.grazed && t.grazed.of !== own.map((h) => h.id).join()) {
        const { map, box } = own.length ? chart(own) : { map: nowhere, box: [0, 0, 0, 0] };
        if (t.grazed.map.value !== nowhere) t.grazed.map.value.dispose();
        t.grazed.map.value = map;
        t.grazed.box.value.set(...box);
        t.grazed.of = own.map((h) => h.id).join();
      }
      t.keeps = own.length ? (x, y, high) => fits(own, x, y, high) : null;
      t.changing = !!t.trees;
    }
    land.stale = true;
  }
  function letGo(h) {
    groups[h.town.i].remove(h.mesh, h.shade);
    h.mesh.geometry.dispose();
    h.mesh.material.dispose();
    h.shade.dispose();
  }
  /* the cows' own service often answers after the map is up: the herds then change places where they stand */
  async function graziers() {
    if (herding) {
      herdsMissed = true;
      return;
    }
    herdsAt = performance.now();
    const list = seen();
    const key = herdKey(list);
    if (key === herded) return;
    herding = true;
    try {
      const placed = [];
      for (const h of list) {
        if (clearing(h)) placed.push(tale.apart(h));
        await turn();
      }
      const own = tale.own();
      if (own) placed.push(own);
      if (placed.length) await art.load(['cows']);
      for (const h of placed) {
        h.id = ++herdsMade;
        pasture(h, { art, group: groups[h.town.i], night: cutNight });
        await turn();
      }
      herded = key;
      /* out of sight they simply change places; in sight the old ones shrink away as the new ones grow */
      for (const h of W.herds) h.going = true;
      if (!fade) W.herds.splice(0).forEach(letGo);
      W.herds.push(...placed);
      if (!fade) for (const h of placed) h.there = 1;
      clearFor(placed);
      followCow();
      changed();
    } finally {
      herding = false;
      if (herdsMissed) checkHerds();
      herdsMissed = false;
    }
  }
  /* the cow of a real collar with this serial number, as drawn on this town */
  function cowOf(serial, town) {
    for (const h of W.herds) {
      const c = !h.going && h.town === town && h.life.cows.find((o) => o.serial === serial);
      if (c) return { c, h };
    }
    return null;
  }
  /* the herds have been laid out again. The cow whose page is open stays where she stands, if her new place is near that; the
     camera goes to her if it is not */
  function followCow() {
    const found = visit?.cow != null && cowOf(visit.cow, visit.town);
    if (!found) return;
    const [x, y] = found.c.q;
    if (visit.stands && Math.hypot(x - visit.p[0], y - visit.p[1]) < MOVED) return;
    visit.stands = true;
    visit.p = [x, y];
    visit.view = spotted();
    if (visit.free) return;
    Object.assign(to, visit.view);
    fly(VISIT);
    if (flight) flight.low = true;
  }
  /* once a second at most, however often the app paints */
  function checkHerds() {
    if (herdsDue || (herded === null && !herding)) return;
    herdsDue = setTimeout(() => {
      herdsDue = 0;
      graziers().catch(ignore);
    }, Math.max(0, herdsAt + 1000 - performance.now()));
  }

  /* ---------- what has been made so far ---------- */
  const raised = new Map();
  function plant(t) {
    /* there already if a picture did not arrive the last time */
    if (t.trees) return;
    /* no tree beside the railway or a building stands over a main road, seen from where the forest rests */
    const main = t.sketch.ways.filter((v) => v.kind < 4);
    const [ax, ay] = [Math.sin(YAW) / Math.tan(like().pitch), Math.cos(YAW) / Math.tan(like().pitch)];
    const over = (q, v) => q.x > v.box[0] - 4 && q.x < v.box[2] + 4 && q.y > v.box[1] - 1 && q.y < v.box[3] + 5 && [0.3, 0.6, 0.9].some((k) => distLine(q.x - ax * q.h * k, q.y - ay * q.h * k, v.p) < q.w * 0.42);
    t.wood = t.wood.filter((q) => q.flat || !main.some((v) => over(q, v)));
    // The large decorative woodland stand-ins follow the same low-grove rule as the town's own trees.
    t.wood = t.wood.filter((q) => {
      if (!q.wood || q.bush || q.side) return true;
      const scale = groveAt(t.sketch, W.inWater, q.x, q.y);
      if (!scale) return false;
      q.h *= scale;
      q.w *= scale;
      q.z0 *= scale;
      return true;
    });
    standing(t, { W, art, sizes: SIZES, group: groups[t.i], night: cutNight, thin: woodsWay });
    tale.dress(t.trees);
    windy.push(t.uniforms[0].time);
    /* a building with bushes waits for their one picture (`wanted`), so that none of them comes after it */
    if (t.marks.some((m) => m.bushes)) art.load(['bushes']).then(changed, changed);
    t.changing = true;
  }
  async function rooted(t) {
    plant(t);
    await turn();
    await art.load(['trees']);
    t.rooted = true;
  }
  function raise(t) {
    if (!raised.has(t)) {
      const work = async () => {
        await rooted(t);
        await art.load(t.marks.filter((m) => !m.local).map((m) => m.pic));
        await turn();
        for (const o of groups[t.i].children) await shader(o);
        t.ready = true;
      };
      raised.set(
        t,
        work().catch((error) => {
          raised.delete(t);
          throw error;
        }),
      );
    }
    return raised.get(t);
  }
  let first = null;
  const cattle = () => (first ||= graziers().catch((error) => {
    first = null;
    throw error;
  }));
  async function town(slug) {
    const t = townBy(slug);
    if (!t) throw new Error(`The 3D map has no land for ${slug}`);
    await Promise.all([raise(t), cattle()]);
  }

  /* What every 3D view has: the sky, the country beyond, the trains, the names. Null until it is there */
  let kit = null;
  /* London, where the line leaves for it (london.js) */
  const london = skyline(host.assetBase, changed, host.london === false);
  /* it bursts, or stands where the homepage's story has it, by the forest's own time, which is what it is painted by */
  const londons = {
    load: london.load,
    get here() {
      return london.here;
    },
    get lively() {
      return london.lively(now);
    },
    stand(at) {
      london.stand(at, now, calm());
      kit?.label.forget();
      changed();
    },
    burst() {
      london.burst({ now, calm: calm() });
      kit?.label.forget();
      changed();
    },
  };
  let kitting = null;
  /* the real trains as the app last said, for when there are trains to steer */
  let real = [];
  let realBuses = [];
  let brush = null;
  let cliffAgain = null;
  async function basics() {
    const lamp = lights(scene, slight());
    lamp.set(night.value);
    const beyond = await country(scene, aniso, turn);
    const grain = texture(await noise(256, 6, 21, 96, 160, turn), aniso);
    grain.wrapS = grain.wrapT = T.RepeatWrapping;
    grain.colorSpace = T.NoColorSpace;
    /* the painted cut edge: the land is not shown before it is there. Without it, plain bands of earth until there is signal */
    const cliff = art.texture('edge/cliff');
    cliff.colorSpace = T.NoColorSpace;
    cliff.wrapS = T.RepeatWrapping;
    await art.load(['edge/cliff']).catch((error) => {
      if (error === GONE) throw error;
      cliff.image = cliffPaint();
      cliff.needsUpdate = true;
      cliffAgain = () => art.load(['edge/cliff']).then(() => {
        window.removeEventListener('online', cliffAgain);
        changed();
      }, ignore);
      window.addEventListener('online', cliffAgain);
    });
    paints.push(grain);
    await turn();
    brush = await brushes(W, turn);
    const blocks = lands({ carve: W.carve, groups, blank, sharp: land.sharp, near, fore, cliff, grain, dusk: night, lip, turn });
    const rails = await railway({ W, groups, links, shift, depth: DEPTH, aniso, rnd, lane: CAR.lane, turn, art, changed });
    await turn();
    /* Asked twice for every carriage in every frame. The map is cut into squares for it: one that no outline goes through is on the
       same town all over */
    const squares = new Map();
    const liftAt = (p) => {
      const [i, j] = [Math.floor(p[0] * 2), Math.floor(p[1] * 2)];
      const key = i * 4096 + j;
      let t = squares.get(key);
      if (t === undefined) {
        const c = [(i + 0.5) / 2, (j + 0.5) / 2];
        const by = W.towns.filter(({ box: b }) => c[0] > b[0] - 1 && c[0] < b[2] + 1 && c[1] > b[1] - 1 && c[1] < b[3] + 1);
        t = by.some((o) => distLine(...c, o.poly, true) < 0.36) ? 'cut' : W.townOf(c) || null;
        squares.set(key, t);
      }
      if (t === 'cut') t = W.townOf(p);
      return t ? heightOf(t) : 0;
    };
    const fleet = await trains({ W, scene, aniso, night, liftAt, heightOf, turn });
    goUnder(fleet.meshes.flatMap((m) => m.material));
    const buses = busfleet({ scene, W, groups, aniso, night, heightOf });
    const you = youMarker({
      aniso, calm, font, pr, cam, size, lean, dark: () => host.dark(), blue: () => host.blue?.(),
      things: (p, t) => [...things().filter((q) => Math.hypot(q.x - p[0], q.z - p[1]) < 48), ...(t ? close1.round(t, p, 4) : [])],
      facing: () => host.facing?.() ?? null,
      /* the pin of the place that is open, on the screen: a painted building has none */
      opened: () => (visit && !visit.m ? pr(visit.p[0], heightOf(visit.town), visit.p[1]) : null),
      drop: tale.drop,
    });
    scene.add(you.root);
    const label = names({
      g,
      W,
      london,
      cam,
      /* one of its own: it is kept pointed at the resting view between pieces of work */
      probe: cam.clone(),
      aim,
      pr,
      ground: (x, y) => floor(x, y, to, [0, 0], middle(), 0),
      to,
      view,
      off,
      size,
      free: area,
      taken: () => (strayed ? host.pill?.() || null : null),
      perch: () => host.robin?.() || null,
      sees: (t) => !strayed || insight(t),
      phone,
      always,
      calm,
      heightOf,
      dark: () => host.dark(),
      trainNear: fleet.near,
      pointed: () => (dive.on || up ? null : hover || press),
      few: tale.few,
      first: tale.first,
      room: () => host.room?.() || null,
      called: tale.called,
    });
    /* onto the graphics card one a frame */
    for (const t of [...beyond.textures, grain, cliff, ...rails.textures, ...fleet.textures, ...buses.textures, ...you.textures]) {
      await turn(true);
      R.initTexture(t);
    }
    const between = seams(W, size);
    scene.add(between.mesh);
    /* the app's gold boundary round the towns: the homepage gives no colours for it */
    const colours = host.border?.();
    const bounds = colours ? gold(W, size, colours, night) : null;
    if (bounds) scene.add(bounds.mesh);
    kit = { lamp, beyond, between, bounds, blocks, rails, fleet, buses, you, label };
    nextOn ||= nextMarkers({
      stage: host.stage,
      towns: W.towns,
      stations: W.stations,
      into(ring, i, x, y, z) {
        const { w, h } = size();
        V.set(x, y, z).project(cam);
        ring[i] = ((V.x + 1) / 2) * w;
        ring[i + 1] = ((1 - V.y) / 2) * h;
      },
      height: heightOf,
      tops: TREETOP,
      depth: DEPTH,
      area: nextClear,
      taken: takenNow,
      covered: (x, y) => !!host.pin?.(x, y),
      /* the wheel and a trackpad's pinch over a button are the map's */
      wheel(e) {
        const box = canvas.getBoundingClientRect();
        hear('wheel', { preventDefault: () => e.preventDefault(), offsetX: e.clientX - box.left, offsetY: e.clientY - box.top, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey });
      },
      /* a hand that started on a button, at (x, y): the map's from now, when it has moved or another is on the map already */
      grab(e, x, y, moved) {
        if (!moved && !grip.size) return false;
        const box = canvas.getBoundingClientRect();
        const of = (cx, cy) => ({ pointerId: e.pointerId, pointerType: e.pointerType, button: 0, shiftKey: e.shiftKey, offsetX: cx - box.left, offsetY: cy - box.top });
        hear('pointerdown', of(x, y));
        if (moved) hear('pointermove', of(e.clientX, e.clientY));
        return true;
      },
      tag: (t, side, hot) => label.tag(t, side, hot, size().sharp, true),
      /* its file comes while there is time, on a good connection */
      shown: (t) => void Promise.resolve(host.spare?.(`towns/${t.slug}.bin`)).then((spare) => spare && !down && close1.load(t)).catch(ignore),
      go(t, keyed) {
        if (!live()) return;
        nextOn.hide();
        hasten(t);
        host.onNext(t.slug, keyed);
      },
    });
    fleet.steer(targetsFor(W, real));
    buses.steer(realBuses);
    tale.ready(kit);
    nightWas = -1;
  }
  const base = () => (kitting ||= basics());
  /* on to the next town from the raised one (next.js), made with the names */
  let nextOn = null;
  let nextSeen = '';
  let nextPan = false;
  let pinsNow = '';
  /* the clear part of the map for them: above the sheet where that is pulled up over the land too */
  function nextClear() {
    const a = area();
    const up2 = (host.foot?.() || 0) - (host.insets()?.bottom || 0);
    if (up2 > 0) a.h = Math.max(0, a.h - up2);
    return a;
  }
  /* Only the narrow, standalone town view gets edge exploration. Forest, Community and visits/directions retain their bounds. */
  const phoneTownEdges = () => phone() && !!host.onNext && !!up && !visit && !owns && !dive.on;
  const nextEdge = () => {
    const a = nextClear(), m = middle();
    const x = a.x + a.w / 2, y = a.y + a.h / 2, high = heightOf(up);
    const home = floor(x, y, rests, [0, 0], m, high);
    const centre = floor(x, y, view, [0, 0], m, high);
    return { home, centre, pixels: Math.hypot(centre[0] - home[0], centre[1] - home[1]) * ppuOf(view) };
  };
  /* from close to the reader is looking at streets, or at the app's pins, sooner: how much nearer than the town's own view that is, and whether they have gone */
  let nextRest = null;
  let nextRestAt = '';
  let nextClose = false;
  function closeTo() {
    const a = area();
    const key = `${up.slug},${a.w},${a.h}`;
    if (key !== nextRestAt) [nextRestAt, nextRest] = [key, whole(up).dist];
    const pins = !!host.pins?.();
    nextClose = nextRest / view.dist > (nextClose ? (pins ? NEXT_BACK_PINS : NEXT_BACK) : pins ? NEXT_GONE_PINS : NEXT_GONE);
    return nextClose;
  }
  /* what they are never over: the way-back pill, the robin and the app's controls. With what each costs to be over: "You" and the town's buildings */
  /* the least that a finger can be sure of, in pixels */
  const SMALLEST_TAP = 24;
  const PIN_ROOM = 56;
  function takenNow() {
    const boxes = [];
    for (const o of [host.pill?.(), host.robin?.()]) if (o) boxes.push([o.x, o.y, o.w, o.h]);
    for (const o of host.controls?.() || []) boxes.push(o);
    const you = kit.you.spot();
    if (you) {
      boxes.push([you.foot[0] - 22, you.foot[1] - 30, 44, 44, 5000]);
      if (you.bubble) boxes.push([...you.bubble, 5000]);
    }
    for (const m of every) {
      if (m.town !== up || !m.mesh?.visible) continue;
      const foot = pr(m.q[0], heightOf(up), m.q[1]);
      const tall = foot[1] - crown(m.q, heightOf(up), m.H * m.size)[1];
      /* a building is what the reader taps: they keep off it as off You, and off a finger's room round a small one */
      const [bw, bh] = [Math.max(SMALLEST_TAP, (tall * m.W) / m.H), Math.max(SMALLEST_TAP, tall)];
      boxes.push([foot[0] - bw / 2, foot[1] - tall / 2 - bh / 2, bw, bh, 5000]);
    }
    /* nor over a pin or a group of them, which is tapped too and may stand for thousands, with a finger's room round its face */
    for (const [x, y, bw, bh] of host.pinBoxes?.() || []) {
      const [wide, tall] = [Math.max(PIN_ROOM, bw), Math.max(PIN_ROOM, bh)];
      boxes.push([x + bw / 2 - wide / 2, y + bh / 2 - tall / 2, wide, tall, 10000]);
    }
    return boxes;
  }
  /* they are there for a town that stands by itself, at rest or in the reader's hand: not on the way to or from anything */
  function nextTowns() {
    if (!nextOn) return;
    /* only where the app can go on to one: not on the homepage */
    if (!host.onNext || !up || visit || owns || shown !== 1 || dive.on || flight || staging || growth || opening || tale.on || after) {
      nextSeen = '';
      nextOn.hide();
      return;
    }
    const { w, h } = size();
    const night1 = host.dark();
    /* and as its buildings come up, or grow: one placed before them would be left over one */
    let built = 0;
    for (const m of every) if (m.town === up && m.mesh?.visible) built += Math.round(m.H * m.size * 100) + 1;
    /* while a hand or its push has the map they stay where they are on the screen, and are placed again when it is still */
    const steady = grip.busy || gliding;
    const edges = phoneTownEdges();
    if (edges && !steady && !strayed) nextPan = false;
    const seen = `${steady},${built},${up.slug},${eye},${w},${h},${night1},${heightOf(up)},${tilted},${host.foot?.()},${!!host.pins?.()},${host.pinKey?.()}${edges ? `,edge:${nextPan}` : ''}`;
    if (seen === nextSeen) return;
    nextSeen = seen;
    /* On a phone the town at rest has no hints, nor do zoom and rotation alone reveal them. A revealed edge can stay as the reader zooms. */
    if (nextClear().h < 44 || (edges ? !nextPan : closeTo())) nextOn.hide();
    else nextOn.update(up, night1, steady, edges ? nextEdge() : null);
  }
  /* everything there is of these in the scene is drawn once, one pixel wide and never shown, piece by piece */
  /* One shader does for everything of a kind, so each is asked for once. The graphics card can make them by itself meanwhile */
  const shaders = new Map();
  const kindOf = (o) =>
    /* the lights come with the first of the 3D views, and they are part of it */
    `${!!kitting},${o.isInstancedMesh},${!!o.instanceColor},${o.castShadow},${o.receiveShadow},` +
    [].concat(o.material || []).map((m) => [m.type, m.fragmentShader?.length, m.vertexShader?.length, !!m.map, !!m.emissiveMap, m.transparent, m.alphaTest, m.vertexColors, m.flatShading, m.fog].join()).join();
  const things1 = (part) => (part.children.length ? part.children : [part]);
  function shader(o) {
    const kind = kindOf(o);
    if (!shaders.has(kind)) {
      const made = R.compileAsync(o, cam, scene);
      made.catch(() => shaders.delete(kind));
      shaders.set(kind, made);
    }
    return shaders.get(kind);
  }
  const warmed = new Set();
  async function ready3d(parts) {
    const rest = [];
    for (const part of parts) {
      let fresh = false;
      for (const o of things1(part)) {
        const kind = kindOf(o);
        await shader(o);
        fresh ||= !warmed.has(kind);
        warmed.add(kind);
        await turn();
      }
      if (!fresh) {
        rest.push(part);
        continue;
      }
      await turn(true);
      warm([part]);
    }
    if (!rest.length) return;
    await turn(true);
    warm(rest);
  }
  const grazing = () => W.herds.filter((h) => !h.going);
  /* a town's land, houses and railway */
  const blocks = new Map();
  async function block(t) {
    if (!blocks.has(t))
      blocks.set(
        t,
        (async () => {
          await base();
          await kit.blocks.make(t);
          await close1.far(t);
          if (land.small) t.mesh.material[0].map = land.small;
          await kit.rails.lay(t);
        })(),
      );
    return blocks.get(t);
  }
  /* one town, to stand by itself */
  async function alone3d(t) {
    await Promise.all([town(t.slug), block(t)]);
    if (!land.small) await detail(t, true);
    if (land.small) t.mesh.material[0].map = land.small;
    if (t.made) return;
    clearFor(grazing());
    await ready3d([groups[t.i], dive.sheet, ...scene.children.filter((o) => !o.isLight && !groups.includes(o) && o !== links && o !== dive.sheet)]);
    t.made = true;
  }
  /* the small painting of all the ground, which is kept */
  let ground1 = null;
  const under3d = () =>
    (ground1 ||= painted(GROUND_SMALL).then(
      (t) => {
        land.small = t;
        if (!land.full) land.sharp.map.value = t;
        spent();
      },
      (error) => {
        ground1 = null;
        throw error;
      },
    ));
  /* one town of the forest. The pictures of its landmarks can still be on their way */
  async function stand(t) {
    raise(t).catch(ignore);
    plant(t);
    await block(t);
    if (t.made) return;
    clearFor(grazing(), [t]);
    await ready3d([groups[t.i]]);
    t.made = true;
    nightWas = -1;
    changed();
  }
  /* the app's map as a sheet is for the way into a town: `foresee` warms it up */
  const around = () => scene.children.filter((o) => !o.isLight && !groups.includes(o) && o !== dive.sheet);
  /* The graphics card is behind with what it has been given to warm up, and the first frame that is shown waits for all of that with
     the whole page standing still. So it is let to catch up first, while the still picture goes on moving */
  async function drawn() {
    const gl = R.getContext();
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) return;
    gl.flush();
    const from = performance.now();
    do await new Promise((done) => setTimeout(done, 8));
    while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED && performance.now() - from < CAUGHT_UP);
    gl.deleteSync(fence);
    await turn();
  }
  /* What the opening needs: all of the land, its railway and its trees. It is made while the pictures of those are on their way, and
     those are asked for first. A landmark whose picture is still on its way hops up when that is there: they are asked for in the
     order in which they come up. The names get their places while it goes on */
  let begun = false;
  let beginning = null;
  const begins = () => (beginning ||= (async () => {
    land.wanted = true;
    if (host.london !== false) london.load();
    const pictures = Promise.all([under3d().then(sharpen), art.load(['trees']), cattle()]);
    pictures.catch(ignore);
    /* the homepage's forest comes up over a still picture that has the 3D shapes of these in it, so it has them from its first frame. One that is late or does not come is its painting until then (`dressing`) */
    const shaped = Promise.allSettled(tale.on ? W.marks.filter((m) => standsOverForest(m) && shapeSheet(m)).map((m) => art.load([shapeSheet(m)]).finally(changed)) : []);
    const rising = fromSouth(W);
    /* on the homepage nothing is shown before all of them are there */
    const overview = !tale.on && host.farPictures && size().w * size().dpr <= 2560 && size().h * size().dpr <= 2200;
    art.queue(rising.flatMap((t) => W.marks.filter((m) => m.town === t).map((m) => m.id)), tale.on ? W.marks.length : undefined, overview);
    await base();
    for (const t of rising) await stand(t);
    await kit.rails.lay(null);
    await ready3d(around());
    await pictures;
    await Promise.all(W.towns.map(rooted));
    /* not waited for for long, as nothing else is (`undressed`) */
    if (tale.on) await Promise.race([shaped, new Promise((done) => setTimeout(done, DRESSING))]);
    for (const t of W.towns) t.mesh.material[0].map = land.small;
    await drawn();
    begun = true;
  })().catch((error) => {
    beginning = null;
    throw error;
  }));
  /* the whole forest */
  let all = false;
  async function forest() {
    await begins();
    await Promise.all(W.towns.map(raise));
    if (land.wanted) await sharpen();
    if (!up && (!shown || growth)) {
      /* the names get their places for the view that is there now: the homepage's page has settled since it last said where that is */
      await host.settled?.();
      frame();
      await kit.label.prepare(turn);
    }
    all = true;
    nightWas = -1;
    if (shown && !up && !growth) refine();
    foresee().catch(ignore);
    /* the reader went on into a town while it was being made */
    if (dive.clear) letLandGo();
  }
  /* the shaders of what a town is made of, seen from near, are the longest step on the way into one. They are made while the
     forest is at rest */
  let foreseen = false;
  async function foresee() {
    if (foreseen) return;
    foreseen = true;
    await turn(true);
    for (const o of [...(await close1.samples(W.towns[0])), dive.sheet]) {
      await shader(o);
      await turn();
    }
  }
  function warm(parts) {
    const was = [];
    const set = (o, on) => {
      was.push([o, o.visible]);
      o.visible = on;
    };
    for (const o of scene.children) if (!o.isLight) set(o, parts.includes(o));
    for (const part of parts) for (const o of part.children) set(o, true);
    aim(cam, view);
    const { w, h } = size();
    R.setViewport(0, 0, 1, 1);
    R.shadowMap.needsUpdate = true;
    try {
      R.render(scene, cam);
    } finally {
      R.setViewport(0, 0, w, h);
      for (const [o, on] of was.reverse()) o.visible = on;
    }
    land.stale = true;
    /* a town page's own picture goes straight back over it */
    wake(true);
  }
  /* which painting of the land this screen has */
  const like = () => stature.PAINTED[phone() ? 0 : 1];
  /* how much of its width the railway has from here */
  const slimOf = (px) => stature.line(px, far, framed, like().rails);
  /* how tall the `i`-th live tree of a town stands from far off, if it is there at all */
  const crownOf = (t, i) => {
    if (t.near >= 0.5) return 0;
    const { wood, tall } = t.sketch.trees;
    const { of, by, least } = crownsNow();
    const large = tall[i] * of * by;
    /* those of the open land are a little smaller than the woods' (detail.js) */
    return (wood[i] ? Math.max(least, large) : large * 0.74) * groveScales(t.sketch, W.inWater)[i];
  };
  /* the same for every tree in a frame */
  let crowns = {};
  function crownsNow() {
    const { crowns: of, trees } = like();
    if (crowns.of !== of || crowns.ppu !== ppu || crowns.held !== held) crowns = { of, ppu, held, by: stature.giants(ppu, held), least: stature.treeSize(trees) };
    return crowns;
  }
  /* what can stand in front of "You" */
  const things = () => [
    ...W.towns.flatMap((t) => t.wood.filter((q) => !q.flat).map((q) => ({ x: q.x, z: q.y, h: () => q.h * q.up * (1 - t.near) * woodLeft(q.x, q.y, q.wild), w: () => q.w * q.up * (1 - t.near) * woodLeft(q.x, q.y, q.wild), lift: () => heightOf(t) }))),
    ...W.towns.flatMap((t) => Array.from(t.sketch.trees.x, (x, i) => ({ x, z: t.sketch.trees.y[i], h: () => crownOf(t, i), w: () => crownOf(t, i) * 0.75, lift: () => heightOf(t) }))),
    ...every.filter((m) => m.mesh).map((m) => ({
      /* where it is drawn, which on its raised town is its real place */
      get x() { return m.q[0]; },
      get z() { return m.q[1]; },
      h: () => m.H * m.size * Math.max(m.pop, 0.01),
      w: () => m.W * m.size * Math.max(m.pop, 0.01) * 1.25,
      lift: () => markHeight(m),
    })),
  ];

  /* ---------- the ground's painting ---------- */
  /* painted a strip at a time straight into the graphics card's memory. `where`: west, north, east and south */
  /* how much of the trees of the woods are gone in a painting for this many pixels of the page to a map unit */
  /* `led`: without the directions' own part, for a town's painting, which is kept long after they end */
  const bareAt = (at, led = true) => (woodsWay && at < 1e8 ? Math.max(led ? guiding : 0, up ? givenWay(at / restPpu(up)) : 0) : 0);
  const paint = (where, scale, { on = turn, ppu = ppuNow(), only, deepest, rim, wrap, room, led } = {}) => {
    const tall = Math.max(where[2] - where[0], where[3] - where[1]);
    return laid((put) => ground(W, { area: where, scale: Math.min(scale, R.capabilities.maxTextureSize / tall), brush, turn: on, ppu, only, deepest, rim, slim: slimOf(ppu), bare: bareAt(ppu, led) }, put), { turn: on, wrap, room });
  };
  /* `at`: from the bottom left of the texture */
  function upload(t, strip, at) {
    const part = new T.CanvasTexture(strip);
    part.colorSpace = t.colorSpace;
    R.copyTextureToTexture(part, t, null, at);
  }
  function mipmap(t) {
    const gl = R.getContext();
    R.state.bindTexture(gl.TEXTURE_2D, R.properties.get(t).__webglTexture);
    gl.generateMipmap(gl.TEXTURE_2D);
    R.state.unbindTexture();
  }
  /* `wrap`: it repeats, for a painting of the ground close to, which is painted on in place, and `room`: how large the texture is, where
     it is larger than what is painted on it now, from its top left */
  async function laid(work, { turn: on = turn, colorSpace = T.SRGBColorSpace, wrap = T.ClampToEdgeWrapping, room } = {}) {
    let t = null;
    const at = new T.Vector2();
    const put = (strip, top, width, height) => {
      if (!t) {
        t = new T.DataTexture(null, ...(room || [width, height]));
        t.source.dataReady = false;
        Object.assign(t, {
          colorSpace,
          anisotropy: aniso,
          wrapS: wrap,
          wrapT: wrap,
          flipY: true,
          minFilter: T.LinearMipmapLinearFilter,
          magFilter: T.LinearFilter,
          generateMipmaps: true,
          needsUpdate: true,
        });
        R.initTexture(t);
        t.generateMipmaps = false;
      }
      upload(t, strip, at.set(0, t.image.height - top - strip.height));
    };
    try {
      await work(put);
      /* the smaller copies of it are made once, when it is whole, in a frame of their own */
      await on(true);
      mipmap(t);
    } catch (error) {
      t?.dispose();
      throw error;
    }
    return t;
  }
  /* All of it as it is from far off, with its houses, trees and streets on it (painting.js): one picture for a phone and one for a wider map. It is
     asked for once, and the small one of it that is kept is made from the same */
  let sheet = null;
  /* unpacked it is large (19 MB, or 39 MB for the wider one), so it is given back once both paintings are made from it, and unpacked again
     for another sharp one */
  const shut = (is) => {
    if (!is.drawing) is.image.then((image) => image.close?.(), ignore);
  };
  const spent = () => {
    if (!sheet || sheet.drawing || !land.small || (land.wanted && !land.full)) return;
    shut(sheet);
    sheet = null;
  };
  const pictured = () => {
    const { name } = like();
    if (sheet?.name !== name) {
      if (sheet) shut(sheet);
      const is = { name, image: art.alone(`ground/${name}`), drawing: 0 };
      sheet = is;
      is.image.catch(() => sheet === is && (sheet = null));
    }
    return sheet;
  };
  /* onto the graphics card a strip at a time, at this many pixels to a map unit or all that it has */
  async function painted(scale) {
    const from = pictured();
    from.drawing++;
    try {
      return await paintedFrom(await from.image, scale);
    } finally {
      from.drawing--;
      if (from !== sheet) shut(from);
    }
  }
  function paintedFrom(image, scale) {
    const wide = Math.min(image.width, R.capabilities.maxTextureSize, scale ? Math.round(GW * scale) : 1e9);
    const tall = Math.round((wide / image.width) * image.height);
    const k = image.height / tall;
    return laid(async (put) => {
      for (let top = 0; top < tall; top += STRIPS) {
        const c = cnv(wide, Math.min(STRIPS, tall - top));
        const q = c.getContext('2d');
        q.imageSmoothingQuality = 'high';
        q.drawImage(image, 0, top * k, image.width, c.height * k, 0, 0, wide, c.height);
        await turn(true);
        put(c, top, wide, tall);
        c.width = c.height = 0;
        await turn();
      }
    }, { colorSpace: T.NoColorSpace });
  }
  /* the part of the whole painting that a finer one covers, for the turf's shader */
  const cover = (box, [a, b, c, d]) => box.set((a - PAD[0]) / GW, 1 - (d - PAD[1]) / GH, GW / (c - a), GH / (d - b));
  async function sharpen() {
    if (land.full || land.painting) return;
    land.painting = true;
    try {
      /* a phone turned sideways has the wider picture, at the grain of its own */
      const full = await painted(slight() && !phone() ? GROUND[0] : 0);
      if (!land.wanted) {
        full.dispose();
        spent();
        return;
      }
      land.full = land.sharp.map.value = full;
      spent();
      land.sharp.share.value = shown && all && !dive.clear ? 0 : 1;
      changed();
    } finally {
      land.painting = false;
    }
  }
  /* a town that stands by itself is seen from much nearer, so it has a finer painting of its own */
  const forgo = (t) => {
    if (!t.own?.full) return;
    t.own.full.dispose();
    t.own.full = null;
    t.own.map.value = blank;
    t.own.share.value = 0;
    close1.drop(t);
    t.arrive = 0;
  };
  /* those that have it, the last one that was asked for first */
  let detailed = [];
  /* It takes about as long as the way in does, so it is made from the first press on: by the time the camera is there its
     streets are coming up. `going`: the town that has been chosen, until it is gone into */
  let going = null;
  const CHANGED = new Error('Another town, or none, is gone into');
  /* `named`: a finger or the mouse has gone down on what leads to it, such as its row in the list */
  let named = null;
  const sought = (t) => up === t || going === t || press === t.slug || hover === t.slug || named === t.slug;
  /* for its file: nothing is made of it while something else moves, unless it is the one gone into */
  const paced = (t, ahead) => async () => {
    if (ahead) await aside(t);
    await (sought(t) ? turn.along() : turn(false, () => sought(t)));
  };
  /* what is made ahead stands aside while a town is raised, so that all of the time is that one's, until it is the one gone into */
  const aside = async (t) => {
    while ((up || urgent) && !sought(t)) {
      await new Promise((done) => setTimeout(done, 100));
      await turn(false, () => sought(t));
    }
  };
  /* one that is pointed at is made at once, and ahead of the queue (`urgent`: how many are being made so) */
  let urgent = 0;
  const hasten = (t) => {
    if (!t.own) return;
    urgent++;
    detail(t, true, true)
      .catch(ignore)
      .finally(() => urgent--);
  };
  /* pixels of the page to a map unit where it stands raised */
  const landing1 = (t) => {
    const v = whole(t);
    return ppuAt(Math.max(4, v.dist - S.lift / Math.sin(Math.max(0.3, v.pitch))));
  };
  /* `raised`: it stands by itself, or is about to. `early`: it has only been pressed yet, and all of this is let go again
     if nothing comes of that */
  async function detail(t, raised = up === t, early = false, ahead = false) {
    const on = async (whole) => {
      if (ahead) await aside(t);
      await (sought(t) ? turn.along(whole, flight ? undefined : 8) : turn(whole, () => sought(t)));
      if (early && !sought(t)) throw CHANGED;
    };
    if (early && t.own.painting) return;
    detailed = [t, ...detailed.filter((o) => o !== t && (o.own.full || o.own.painting))];
    const i = budget();
    /* less finely for one among others in the forest, where the ground close to is painted by itself (closer) */
    const grain = GROUND_TOWN[i] * (raised ? 1 : 0.6);
    if ((t.own.full && t.own.grain >= grain && (t.fine || !t.plan)) || t.own.painting) return;
    t.own.painting = true;
    try {
      const [a, b, c, d] = [t.box[0] - 1, t.box[1] - 1, t.box[2] + 1, t.box[3] + 1];
      /* one whose file cannot be had stays as it is painted from far off */
      if (!(await close1.load(t, paced(t, ahead)))) {
        land.wanted = true;
        await under3d();
        await sharpen();
        return;
      }
      await art.load(['trees']);
      await on();
      await close1.build(t, on);
      if (t.fine) {
        await shader(t.fine.homes);
        for (const k of ['large', 'trees', 'lit']) await shader(t.fine[k]);
        await on();
      }
      const ppu = !raised ? 1e9 : up === t && !flight && !staging ? ppuNow() : landing1(t);
      /* how long this device is busy with it, the waits between its pieces left out */
      let [spent, resumed] = [0, performance.now()];
      const timed = async (whole) => {
        spent += performance.now() - resumed;
        await on(whole);
        resumed = performance.now();
      };
      const full = await paint([a, b, c, d], grain, { on: timed, ppu: clamp(grain / size().dpr, far, ppu), only: t.plan && t, deepest: up === t && !flight && !staging ? undefined : 120, led: false });
      slow = (spent + performance.now() - resumed) / (((c - a) * (d - b) * grain * grain) / 1e6) > TARDY;
      t.own.grain = grain;
      const again = !!t.own.full;
      forgoGround(t);
      t.own.full = t.own.map.value = full;
      cover(t.own.box.value, [a, b, c, d]);
      /* its streets are up already if this is only a finer painting of them */
      /* one that is too far off to show them has nothing to fade: they are there as the camera comes */
      if (!again) t.arrive = shown && !dive.clear && !calm() && stature.fineness(ppuNow(), far) > 0 ? 0 : 1;
      for (const o of detailed.splice(DETAILED[i])) if (o !== up) forgo(o);
      attended = '';
      changed();
    } catch (error) {
      if (!t.own.full) close1.drop(t);
      throw error;
    } finally {
      t.own.painting = false;
    }
  }
  const forgoGround = (t) => {
    t.own.full?.dispose();
    t.own.full = null;
  };
  /* ---------- seen from close to ---------- */
  /* on the homepage's way to the tagged tree: the view that ends in, whose ground is painted before the camera is there */
  const oncoming = () => (tale.on && !up && !flight && (gliding || bound()) && tale.ahead) || null;
  /* what is going to be seen: on the way to one place that is what is seen from there */
  const goal = () => ((flight?.low && visit) || inbound() ? to : oncoming()?.view || view);
  /* it turns with the reader, or is about to: what is in view now is not what is in a moment */
  const turning = () => !!visit && !!told && told.heading !== null && !visit.free;
  /* the ground in the clear part of the screen, and a little round it */
  function inView(more, from = 0, there = null) {
    const b = [1e9, 1e9, -1e9, -1e9];
    const v = there || goal();
    const measured = () => [area(), there || v === view ? off : middle()];
    /* the page's words leave another part of the screen clear there */
    const next = oncoming();
    const [a, mid] = next ? host.within(next.insets, measured) : measured();
    for (const [x, y] of [[a.x, a.y + a.h * from], [a.x + a.w, a.y + a.h * from], [a.x, a.y + a.h], [a.x + a.w, a.y + a.h]]) {
      const p = floor(x, y, v, [0, 0], mid);
      [b[0], b[1], b[2], b[3]] = [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])];
    }
    if (turning() && more > 0) {
      /* a square that holds the view whichever way it turns */
      const [x, z] = turnsRound();
      const r = Math.max(...[[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].map(([p, q]) => Math.hypot(p - x, q - z)));
      [b[0], b[1], b[2], b[3]] = [x - r, z - r, x + r, z + r];
      more = 0.02;
    }
    const [mx, my] = [(b[2] - b[0]) * more, (b[3] - b[1]) * more];
    return [Math.max(PAD[0], b[0] - mx), Math.max(PAD[1], b[1] - my), Math.min(PAD[2], b[2] + mx), Math.min(PAD[3], b[3] + my)];
  }
  const within = (a, b) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
  /* pixels of the scene to a map unit in the middle of the view */
  const grainOf = () => size().dpr * ppuOf(goal());
  /* the finer painting there is will do at this scale: one made for here would have its streets much the same width */
  const will = (o, scale) => !!o.at && o.scale > scale * COARSER[o.edge.value === EDGE[1] ? 1 : 0] && o.rim === !!up;
  /* it will do for what is in view now */
  const serves = (o, at, scale) => will(o, scale) && within(at, o.at) && o.plans === plans(o.at);
  /* the towns on this ground whose streets are known */
  const plans = ([a, b, c, d]) => W.towns.filter((t) => t.fine && t.box[0] - 1 < c && t.box[2] + 1 > a && t.box[1] - 1 < d && t.box[3] + 1 > b).map((t) => t.i).join() + (guiding ? (guiding < 1 ? '|leading' : '|led') : '');
  const looking = () => shown === 1 && !dive.on && !!kit && !host.unseen?.();
  /* a hand or a move has the view */
  const moved = () => grip.busy || gliding || !!flight;
  /* how much of `a` is in `b` */
  const shares = (a, b) => (Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))) / ((a[2] - a[0]) * (a[3] - a[1]));
  /* the ground at `at` is still where a view is, whichever of the two is the larger by now */
  const stillOn = (at, v) => {
    const seen = inView(0, 0, v);
    return Math.max(shares(seen, at), shares(at, seen)) >= 0.4;
  };
  function drop(o) {
    if (!o.at) return;
    o.map.value.dispose();
    o.map.value = blank;
    o.share.value = o.come.value = 0;
    o.at = null;
  }
  const dropNear = () => [near, fore].forEach(drop);
  /* `window`: the pixels of its grid that are painted now (patch.js) */
  function painted1(o, window) {
    o.window = window;
    o.at = shownOf(window, o.scale);
    cover(o.box.value, o.at);
  }
  /* a move waits for what is painted, which is then done in what each frame leaves; not on a device that already draws as plainly as
     it can */
  const hurried = () => moved() && !size().plain;
  /* that of a raised town does not wait for it to have settled either */
  const inTurn = (whole) => (hurried() || (up && !moved()) || turning() || goal() !== view ? turn.along(whole) : turn(whole, hurried));
  /* paints this much of the ground for `o` and lays it on the land once it is all there. `seen()`: is it still what is looked at? */
  /* `ahead`: it is for this view, which a zoom is on its way to or is in the middle of: it is not held up by the springs, and takes the
     place of one that is up without fading in over the ground without one */
  async function lay(o, at, scale, seen, ahead = null, deepest) {
    o.painting = true;
    let broke = false;
    /* the view it is asked for */
    const asked = eye;
    const [rimmed, next] = [!!up, oncoming()];
    /* Moved on from while it was being painted: there is no use for it any more. Nor for the one of what is looked at once the homepage's camera
       goes on, by itself or with a train: what else is made during that has to go into the same frames (`turn`) */
    /* how long this device is busy with it, the waits between its pieces left out, and the painting until it is in place */
    let [spent, resumed] = [0, performance.now()];
    let full = null;
    const watch = async (whole) => {
      spent += performance.now() - resumed;
      await (ahead && !size().plain ? turn.along(whole, grip.size ? undefined : HURRY) : inTurn(whole));
      resumed = performance.now();
      if (!looking() || !seen(spent) || (o === fore && ((ahead ? grip.size > 0 : reading()) || (tale.on && (gliding || bound()))))) throw STALE;
    };
    try {
      /* its streets are as wide as for the view it is for, as its ground and grain are: on the way to a place that is not the camera's now */
      const ppu = ppuOf(next ? next.view : ahead || goal());
      /* no longer on a side than the card can hold */
      const fine = Math.min(scale, (R.capabilities.maxTextureSize - 2 * GUARD - 2) / Math.max(at[2] - at[0], at[3] - at[1]));
      const window = windowOf(at, fine);
      const [known, herds] = [plans(shownOf(window, fine)), herded];
      /* one for the way to somewhere, and the finer one of the middle, are not painted on ahead of a move */
      const spare = next || o === fore ? 1 : ROOMY;
      const room = [2, 3].map((k) => Math.min(R.capabilities.maxTextureSize, Math.ceil((window[k] - window[k - 2]) * spare)));
      resumed = performance.now();
      full = await paint(landOf(window, fine), fine, { on: watch, rim: rimmed, ppu, wrap: T.RepeatWrapping, room, deepest: next ? 120 : deepest });
      if (o === near && !next) slow = (spent + performance.now() - resumed) / (((window[2] - window[0]) * (window[3] - window[1])) / 1e6) > TARDY;
      /* one for a zoom waits until most of the view as it is now is in it, or, for the finer one, which is only of the middle, all that it
         has to have of that. If the view comes to rest, or fingers hold it still, somewhere that is not, it is of no use */
      const short = () => (o === fore ? !within(middlePart(Math.min(SHARPEST, size().dpr * ppuOf(view)), view).inner, at) : shares(inView(0, 0, view), at) < 0.7);
      while (ahead && moved() && !grip.rested && short()) await watch(true);
      if (ahead && short()) throw STALE;
      const before = o.at && (ahead || within(inView(-0.1, o === near ? 0 : FROM), o.at));
      drop(o);
      /* nor is a finer one of the middle left over a finer one still */
      if (ahead && o === near && fore.at && fore.scale < fine * 1.05) drop(fore);
      const [wide1, tall] = room;
      Object.assign(o, { scale: fine, plans: known, herds, rim: rimmed, ppu, origin: [window[0], window[1]], size: room });
      o.tex.value.set(-window[0] / wide1, 1 - (GH * fine - window[1]) / tall, (GW * fine) / wide1, (GH * fine) / tall);
      painted1(o, window);
      o.map.value = full;
      o.edge.value = EDGE[next ? 1 : 0];
      o.come.value = before ? 1 : 0;
    } catch (error) {
      broke = error !== STALE;
      if (broke) {
        brokeAt = asked;
        throw error;
      }
    } finally {
      if (full && o.map.value !== full) full.dispose();
      o.painting = false;
      attended = '';
      /* not again at once after something broke: the next move asks for it */
      if (!broke) soon();
      changed();
    }
  }
  /* a town whose streets are not there yet, on any of this ground: the houses that are painted on the land from far off go with a painting
     of the ground close to, so every town in it has to be live. Round a raised one there are no others */
  const unready = (rects) => W.towns.some((t) => (!up || t === up) && !t.fine && rects.some((at) => t.box[0] < at[2] && t.box[2] > at[0] && t.box[1] < at[3] && t.box[3] > at[1]) && insight(t));
  /* The painting there is, moved on to take in `need` too: what to paint of it, or nothing where it is as it is to be, or will not do. One
     that was made for the way to somewhere is left as it is */
  function widening(o, need, scale, moving) {
    if (oncoming() || !will(o, scale) || o.edge.value === EDGE[1] || o.plans !== plans(o.at) || o.herds !== herded) return null;
    const lately = moving || performance.now() - releasedAt < RECENTRE;
    const found = extension(o.window, windowOf(need, o.scale), o.size, lately ? { dir: travel, lead: moving, slab: SLAB } : {});
    return found?.steps.length && !unready(found.steps.map(({ rect }) => landOf(rect, o.scale))) ? found : null;
  }
  /* Paints what is newly wanted into the same texture, over what is left behind, a piece at a time. What is shown of it is at every step
     only what is painted there */
  /* how often a painting has been painted on, rather than made whole */
  let extensions = 0;
  async function extend(o, { keep, steps }, holds) {
    extensions++;
    o.painting = true;
    let broke = false;
    /* the view it is asked for */
    const asked = eye;
    const map = o.map.value;
    const end = shownOf(steps.at(-1).window, o.scale);
    const still = () => looking() && o.map.value === map && o.rim === !!up && o.plans === plans(o.at);
    const watch = async (whole) => {
      /* once let go it is short enough not to wait for the springs */
      await (hurried() ? turn.along(whole) : turn(whole, () => !moved() || hurried()));
      /* what one looks at gives way to the ground round it as soon as the reader moves */
      if (!still() || (o === fore && reading())) throw STALE;
    };
    const put = (rect) => (strip, top) => {
      if (!still()) throw STALE;
      for (const { from, to, size: [w, h] } of wrapped([rect[0], rect[1] + top, rect[2], rect[1] + top + strip.height], o.origin, o.size)) {
        let part = strip;
        if (w !== strip.width || h !== strip.height) {
          part = cnv(w, h);
          part.getContext('2d').drawImage(strip, -from[0], -from[1]);
        }
        upload(map, part, texel.set(to[0], o.size[1] - to[1] - h));
        if (part !== strip) part.width = part.height = 0;
      }
    };
    try {
      painted1(o, keep);
      o.plans = plans(o.at);
      changed();
      for (const { rect, window } of steps) {
        const deepest = Math.max(64, Math.ceil((moved() ? PIECE / 3 : PIECE) / (rect[2] - rect[0])));
        await ground(W, { area: landOf(rect, o.scale), scale: o.scale, brush, turn: watch, ppu: o.ppu, rim: o.rim, slim: slimOf(o.ppu), deepest, bare: bareAt(o.ppu) }, put(rect));
        await watch(true);
        mipmap(map);
        painted1(o, window);
        o.plans = plans(o.at);
        changed();
        /* the view has gone where this will not reach: what is painted is kept, and the rest is worked out anew */
        if (!holds(end)) break;
      }
    } catch (error) {
      broke = error !== STALE;
      if (broke) {
        brokeAt = asked;
        throw error;
      }
    } finally {
      o.painting = false;
      attended = '';
      if (!broke) soon();
      changed();
    }
  }
  const texel = new T.Vector2();
  /* Once a hand or a move has let go: what is missing from the view at once, and a little later what it takes to have it round the view
     again. `travel`: the way the view last went, west to east and north to south, and `releasedAt`: when it was let go */
  let brokeAt = null;
  const travel = [0, 0];
  const last = [0, 0];
  let releasedAt = -1e9;
  const timers = [0, 0];
  const stopSoon = () => timers.forEach(clearTimeout);
  function soon() {
    stopSoon();
    if (down) return;
    [SETTLE, RECENTRE + SETTLE].forEach((wait, i) => {
      timers[i] = setTimeout(() => {
        if (looking() && !moved()) closer().catch(ignore);
      }, wait);
    });
  }
  /* the reader has the view, and it is not on a way of its own */
  const reading = () => (grip.busy || gliding) && !flight && !tale.on;
  /* what is looked at, for a grain of the screen's: the part of the clear view to paint, what of it must have it, and at what scale */
  function middlePart(grain, there = null) {
    const [a, b, c, d] = inView(0.14, FROM, there);
    /* with more of it than there are pixels for, half of that comes off its size and half off its grain */
    const less = Math.min(1, Math.sqrt(Math.sqrt(SPOTTED[budget()] / ((c - a) * (d - b))) / grain));
    const [x, y] = [((c - a) * (1 - less)) / 2, ((d - b) * (1 - less)) / 2];
    return {
      part: [a + x, b + y, c - x, d - y],
      inner: [a + x * 1.5 + (c - a) * 0.1, b + y * 1.5 + (d - b) * 0.1, c - x * 1.5 - (c - a) * 0.1, d - y * 1.5 - (d - b) * 0.1],
      whole: [a, b, c, d],
      fine: grain * less,
    };
  }
  /* the grain of the ground's painting that is there without one from close to */
  function underneath() {
    const mid = up || W.townOf([view.x, view.z]);
    return mid?.own?.full ? mid.own.grain : !up && land.full ? GROUND[budget()] : GROUND_SMALL;
  }
  /* In the reader's zoom, the ground close to is painted for what is coming: for where a wheel, a double tap or a glide ends, at once, and
     while fingers are still drawing nearer or farther, in quick steps of the view that is coming. One that is up stays until the next is whole.
     A move that does not zoom has nothing of this */
  /* how often the finer one of the middle has been begun */
  let middles = 0;
  /* the last painting was too slow for steps to be of use here */
  let slow = false;
  function paintAhead() {
    if (size().plain || tale.on || flight || !looking() || near.painting || fore.painting || brokeAt === eye) return;
    const end = grip.ahead();
    /* fingers that have zoomed it and are held still have a still picture, which anything can paint behind: it is as good as at rest */
    const soon = end ? null : grip.coming(SOONER);
    if (soon ? slow : !end && !grip.rested) return;
    const there = end || soon || view;
    const grain = size().dpr * ppuOf(there);
    const has = underneath();
    if (grain < has * 1.3) return;
    /* drawing away past what is painted close to, which leaves the edges with only the town's own painting */
    const wider = !!near.at && there.dist > view.dist * 1.05 && !within(inView(0, 0, there), near.at);
    const have = near.at && near.rim === !!up ? near.scale : has;
    const at = inView(soon ? 0.05 : 0.12, 0, there);
    const pixels = soon ? STEP_PIXELS : PATCH[budget()];
    const scale = Math.min(FINEST, grain, Math.sqrt(pixels / ((at[2] - at[0]) * (at[3] - at[1]))));
    /* one for where it ends is as it would be made there at rest, so that it is not made again */
    if (!wider && (soon ? scale < have * WORTH : will(near, scale))) {
      /* and with that there, the finer one of the middle */
      const sharpest = Math.min(SHARPEST, grain);
      if (!end || sharpest < near.scale * FINER) return;
      const { part, inner, fine } = middlePart(sharpest, end);
      if (serves(fore, inner, fine) || unready([part])) return;
      middles++;
      return void lay(fore, part, fine, () => stillOn(part, grip.ahead() || view), end).catch(ignore);
    }
    /* (none that is coarser than the town's own painting under it) */
    if (scale <= (wider ? has : have * 1.1) || unready([at])) return;
    /* given up only once it would not be finer than what is up, or the view has left it */
    const better = () => wider || !(near.at && near.rim === !!up && near.scale > scale * 0.95);
    const since = performance.now();
    /* while fingers draw it, one of the steps on the way: not one that is late, nor one only just begun once the end is known to be much finer */
    const wanted = (spent) => {
      if (!soon) return !grip.coming(SOONER) || performance.now() - since >= BEGUN;
      if (spent > LATE) slow = true;
      /* nor one that will not have in it what the zoom ends at, now that that is known */
      const last = grip.ahead();
      return spent <= LATE && !(last && (shares(inView(0, 0, last), at) < 0.7 || (performance.now() - since < BEGUN && size().dpr * ppuOf(last) > scale * FINER)));
    };
    lay(near, at, scale, (spent) => wanted(spent) && better() && stillOn(at, grip.ahead() || view), there, soon ? Math.ceil(STEP_PIXELS / 2 / ((at[2] - at[0]) * scale)) : undefined).catch(ignore);
  }
  /* `moving`: a hand or a move has the view, and only what there is is painted on ahead of it */
  async function closer(moving = false) {
    /* something broke in painting for this very view: it is not asked for again until that has changed */
    if (brokeAt === eye) return;
    const i = budget();
    if (grainOf() < underneath() * 1.3) return moving ? undefined : dropNear();
    const next = oncoming();
    const at = inView(next ? EARLY[0] : 0.12);
    if (next) {
      const [x, z] = [Math.sin, Math.cos].map((f) => f(next.view.yaw) * next.view.dist * EARLY[1]);
      [at[0], at[1], at[2], at[3]] = [at[0] + Math.min(0, x), at[1] + Math.min(0, z), at[2] + Math.max(0, x), at[3] + Math.max(0, z)];
    }
    const scale = Math.min(FINEST, grainOf(), Math.sqrt(PATCH[i] / ((at[2] - at[0]) * (at[3] - at[1]))));
    if (near.painting || fore.painting) return;
    /* a new one waits for every town in it */
    const blocked = unready([at]);
    /* one that is begun for a view that then moves on a little is still of use: it is moved on from there */
    const kept = (rect, part) => (next || flight ? within(inView(-0.1, part), rect) : shares(inView(0, part), rect) >= 0.4);
    const more = widening(near, inView(LEAD), scale, moving);
    if (more) return extend(near, more, (end) => within(inView(0), end));
    if (!serves(near, inView(0), scale)) {
      /* a move waits for it to have ended, or the finger to be still, unless it has left the one there is all but behind. A zoom under way has
         its own (paintAhead) */
      if (blocked || (moving && (grip.ahead() || grip.coming(SOONER) || (gliding && !(will(near, scale) && shares(inView(0), near.at) < 0.3))))) return;
      return lay(near, at, scale, () => kept(at, 0) && scale >= Math.min(FINEST, grainOf()) * 0.4);
    }
    /* the whole view has it: now what one looks at, unless the view is still on its way or turns with the reader, or the reader moves it */
    const grain = Math.min(SHARPEST, grainOf());
    if (grain < near.scale * FINER) return moving ? undefined : drop(fore);
    if (turning() || moving) return;
    /* where frames are slow the last one can still count as a move when this comes: it is looked at again, or it would never be made */
    if (next || ((gliding || flight) && !inbound())) {
      attended = '';
      return;
    }
    const { part, inner, whole: looked, fine } = middlePart(grain);
    const onward = widening(fore, inner, fine, false);
    if (onward) return extend(fore, onward, (end) => within(middlePart(grain).inner, end));
    if (serves(fore, inner, fine) || blocked) return;
    middles++;
    return lay(fore, part, fine, () => kept(part, FROM) && within(inView(-0.2, FROM), looked) && Math.min(SHARPEST, grainOf()) < grain * 1.6);
  }
  /* how much larger or smaller a building is drawn than one in the middle of the view: over the homepage's woods the camera looks far across the land */
  const depthOf = (m) => view.dist / Math.max(1, Math.hypot(cam.position.x - m.q[0], cam.position.y, cam.position.z - m.q[1]));
  /* the large paintings of what is in view, where it is drawn bigger than the small ones are */
  let large = [];
  async function enlarge() {
    const k = grainOf();
    const { w, h } = size();
    const seen = every
      /* a fountain is modelled: it has no painting to draw large (fountains.js) */
      .filter((m) => !m.fountain && !(tale.on && m.solid?.on) && m.mesh?.visible && m.H * m.pop * m.size * k * (tale.on ? depthOf(m) : 1) > SIZES[m.pic][1] * 1.1)
      .map((m) => ({ id: m.pic, at: pr(m.q[0], markHeight(m) + (m.H * m.size) / 2, m.q[1]), r: (m.H * m.size * k) / size().dpr }))
      .filter(({ at, r }) => at[0] > -r && at[0] < w + r && at[1] > -r && at[1] < h + r)
      .sort((a, b) => Math.hypot(a.at[0] - w / 2, a.at[1] - h / 2) - Math.hypot(b.at[0] - w / 2, b.at[1] - h / 2))
      .slice(0, LARGE)
      .map((m) => m.id);
    const want = [...seen];
    const [trees, cows] = [W.townOf([view.x, view.z])?.near > 0.5 ? stature.treeSize(stature.treeGap(k, ppuNow())) : stature.treeSize(like().trees), COW_TALL * stature.cow(ppuNow(), far, framed)];
    if (trees * k > (SIZES.trees[1] / 2) * 1.2) want.push('trees');
    if (W.herds.length && cows * k > (SIZES.cows[1] / 3) * 1.2) want.push('cows');
    large = [...seen, ...large.filter((id) => !seen.includes(id))];
    for (const id of large.splice(LARGE)) art.usual(id);
    for (const id of want) await art.larger(id).then((is) => is && changed());
  }
  /* once it has come to rest: what is in view, as fine as it is seen */
  let attended = '';
  let due = 0;
  let finishing = 0;
  /* a hand or a move had the view in the last frame */
  let wasHeld = false;
  /* While the forest rests, the towns a reader is likeliest to go into are made as they will stand: their file, their houses and trees and
     the painting of their ground, so that a tap has only the camera to move. Theirs first, then in the order of the app's list. `host.spare`
     says whether that may be spent on this device and this connection */
  let readying = 0;
  let making = false;
  /* this has still to be done: it was never begun, or something broke it off */
  let owed = false;
  let down = false;
  const spare = () => !down && !!host.spare && looking() && !up && !visit && !opening && !growth && !tale.on && !flight && !grip.busy && !size().plain;
  function likeliest() {
    const fix = host.you();
    const theirs = fix && W.townOf(xy(fix.lon, fix.lat));
    const list = host.order?.() || [];
    const place = (t) => (t === theirs ? -1 : (list.indexOf(t.slug) + 1 || list.length + 1) - 1);
    return [...W.towns].sort((a, b) => place(a) - place(b));
  }
  async function getReady() {
    readying = 0;
    if (making || !spare()) return;
    making = true;
    owed = false;
    let broken = false;
    /* nothing in the view will tell of a better connection, or of a file that can be had by now: it is asked again by the clock */
    let later = false;
    try {
      const order = likeliest();
      /* the first few as they will stand, then of all the others their houses and trees, which is the longest part of the making */
      for (const [i, t] of order.entries()) {
        if ((broken = !spare())) break;
        if (!(await host.spare(`towns/${t.slug}.bin`))) {
          later = true;
          break;
        }
        if (!(await close1.load(t, paced(t, true)))) later = true;
        else if (i < READY[budget()]) await detail(t, true, false, true);
      }
    } finally {
      making = false;
      owed ||= broken || later;
      if (later) arm(LATER);
    }
  }
  /* by a timer of its own, so that it needs no more frames than the one that asks for it */
  const arm = (wait = SOON) => {
    if (owed && !readying && !making && spare()) readying = setTimeout(() => getReady().catch(ignore), wait);
  };
  /* on the way into a town that has its streets: what one looks at there is painted as the camera goes */
  const inbound = () => !!flight && !!up && !visit && !dive.on && !!up.fine && !!up.own?.full;
  function attend(busy) {
    if (busy) {
      clearTimeout(readying);
      readying = 0;
    } else arm();
    const early = busy && (!!oncoming() || inbound());
    if ((busy && !turning() && !early) || !looking()) {
      clearTimeout(due);
      due = 0;
    } else if (!due && attended !== eye)
      due = setTimeout(() => {
        due = 0;
        if (!looking() || grip.busy || (flight && !inbound())) return;
        /* the rest waits until it is there */
        if (early) return void closer().catch(ignore);
        attended = eye;
        finishing++;
        Promise.allSettled([closer(), enlarge(), arrivals()]).then(() => {
          finishing--;
          owed = true;
          arm();
        });
      }, busy && !early ? LOOK : PAUSE);
  }

  /* The towns in view from near enough for their streets: the one in the middle first */
  const nearby = () =>
    up || stature.fineness(ppuNow(), far) < 0.03
      ? []
      : W.towns
          .filter((t) => t.made && insight(t))
          .map((t) => ({ t, d: inPoly(view.x, view.z, t.poly) ? 0 : distLine(view.x, view.z, t.poly, true) }))
          .sort((a, b) => a.d - b.d)
          .slice(0, DETAILED[budget()])
          .map((o) => o.t);
  async function arrivals() {
    /* on the homepage the one in the middle comes first */
    for (const t of tale.on ? nearby() : nearby().reverse()) if (looking()) await detail(t);
  }

  /* the app's map shows none of the land: what only the 3D view needs goes back while that is all there is */
  let releasing = 0;
  function letLandGo() {
    clearTimeout(releasing);
    releasing = setTimeout(() => {
      if (dive.clear) release();
    }, RELEASE);
  }
  function release() {
    land.wanted = false;
    tale.release();
    if (land.full) {
      land.sharp.map.value = land.small;
      land.sharp.share.value = 0;
      land.full.dispose();
      land.full = null;
    }
    spent();
    /* off the screen a town's own painting goes too, unless there is no other of its ground */
    for (const t of W.towns) if ((t !== up || (!shown && land.small)) && t.slug !== dive.slug) forgo(t);
    detailed = detailed.filter((t) => t.own?.full);
    dropNear();
    brokeAt = null;
    for (const id of ['trees', 'cows', ...large.splice(0)]) art.usual(id);
    kit?.lamp.release();
    land.stale = true;
  }

  /* ---------- the camera ---------- */
  /* `free` is how far the picture is shifted into the part of the screen the app leaves clear: 1 in the forest, 0 over the app's map */
  const view = { x: 0, z: 0, dist: 300, yaw: YAW, pitch: 0.92, free: 1 };
  const to = { ...view };
  const area = () => {
    const { w, h } = size();
    const i = host.insets() || {};
    const [l, t, r, b] = [i.left || 0, i.top || 0, i.right || 0, i.bottom || 0].map((v) => v + 8);
    return { x: l, y: t, w: Math.max(80, w - l - r), h: Math.max(80, h - t - b) };
  };
  /* from the middle of the screen to the middle of its clear part, and as much of that as is drawn now */
  const middle = () => {
    const { w, h } = size();
    const a = area();
    return { x: w / 2 - a.x - a.w / 2, y: h / 2 - a.y - a.h / 2 };
  };
  const off = { x: 0, y: 0 };
  // Only a tilted flat-to-textured handoff has a nonstandard optical centre/focal length.
  // It is eased back to the ordinary camera with the flight, never the gesture camera.
  let handoffLens = null;
  const focal = (lens) => lens?.focal || size().h / (2 * TAN);
  const routeOffset = (v, m, lens) => ({ x: m.x * v.free + (lens?.x || 0), y: m.y * v.free + (lens?.y || 0) });
  const mixLens = (from, to, e) => !from && !to ? null : {
    focal: focal(from) * Math.pow(focal(to) / focal(from), e),
    x: lerp(from?.x || 0, to?.x || 0, e), y: lerp(from?.y || 0, to?.y || 0, e),
  };
  function aim(c, v, m = middle(), lens = null) {
    const { w, h } = size();
    const cosP = v.pitch >= Math.PI / 2 ? 0 : Math.cos(v.pitch);
    c.position.set(v.x + Math.sin(v.yaw) * cosP * v.dist, Math.sin(v.pitch) * v.dist, v.z + Math.cos(v.yaw) * cosP * v.dist);
    c.rotation.set(-v.pitch, v.yaw, 0);
    c.aspect = w / h;
    /* a tablet sees the flat land from very far off, where it is only just over the country round it */
    /* but from close to over a raised town, whose land is that much nearer than `dist` says, it cuts nothing of that away */
    c.near = Math.min(Math.max(Math.min(1, v.dist * 0.25), v.dist * 0.1), Math.max(0.2, (v.dist - high0() / Math.sin(v.pitch)) * 0.4));
    c.far = Math.max(1400, v.dist * 1.6);
    c.fov = lens ? (360 / Math.PI) * Math.atan(h / (2 * lens.focal)) : standardFov;
    c.setViewOffset(w, h, m.x * v.free + (lens?.x || 0), m.y * v.free + (lens?.y || 0), w, h);
    c.updateMatrixWorld();
  }
  const V = new T.Vector3();
  const pr = (x, y, z, c = cam) => {
    const { w, h } = size();
    V.set(x, y, z).project(c);
    return [((V.x + 1) / 2) * w, ((1 - V.y) / 2) * h];
  };
  /* whether that is in view, for what springs up as it comes there (opening.js) */
  const sees = (x, y, z, inside) => {
    const at = pr(x, y, z);
    return sighted(V.z < 1 ? at : null, size(), inside);
  };
  /* where a place is on the screen, on the land as high as the town that is raised, or on its way down, stands now: the app
     puts its pins there. `low`: beside the land, on the country round it. Null for one behind the camera */
  const pinned = () => up || visit?.town || (dive.on && !dive.clear ? townBy(dive.slug) : null);
  function place(lon, lat, low = false) {
    const [x, z] = xy(lon, lat);
    const t = pinned();
    const q = pr(x, (t ? heightOf(t) : 0) - (low ? DEPTH : 0), z);
    return V.z > 1 ? null : q;
  }
  /* The same for thousands of places at once, as a town's trees are. `flat`: where each [lon, lat] is on the land, [x, z, x, z ...], which
     never changes. `spread` puts such places on the screen with one matrix, [x, y, x, y ...] in `out`, NaN for one behind the camera */
  function flat(places) {
    const at = new Float64Array(places.length * 2);
    for (let i = 0; i < places.length; i++) [at[i * 2], at[i * 2 + 1]] = xy(places[i][0], places[i][1]);
    return at;
  }
  const spread = (at, out) => spreads(cam, pinned() ? heightOf(pinned()) : 0)(at, out);
  /* as one camera has them, with the land this high, whatever that camera does afterwards */
  function spreads(c, y) {
    const { w, h } = size();
    const e = new T.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).elements;
    return (at, out) => {
      for (let i = 0; i < at.length; i += 2) {
        const x = at[i];
        const z = at[i + 1];
        const k = e[3] * x + e[7] * y + e[11] * z + e[15];
        const seen = k > 0 && e[2] * x + e[6] * y + e[10] * z + e[14] <= k;
        out[i] = seen ? (((e[0] * x + e[4] * y + e[8] * z + e[12]) / k + 1) / 2) * w : NaN;
        out[i + 1] = seen ? ((1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / k) / 2) * h : NaN;
      }
      return out;
    };
  }
  /* How a raised town is seen, for how the app groups its pins: `key` says which view it is, `scale` how many pixels a map unit has, `lean`
     how much of its depth the land keeps as it leans away, `round` how much of the forest is there round it, `nearer` how many times nearer a reader can still come, `yaw` how it is turned, `at` the land in the middle */
  function lensOf(v, m, c, y) {
    const { x, z, far: off0 } = under0(v, S.lift);
    return {
      key: [v.x, v.z, v.dist, v.yaw, v.pitch, m.x, m.y, c.fov, c.view?.offsetX || 0, c.view?.offsetY || 0].map((n) => Math.round(n * 500)).join(),
      scale: (up ? ppuAt(Math.max(4, off0)) : ppuOf(v)) * TAN / Math.tan((c.fov * Math.PI) / 360),
      lean: Math.sin(v.pitch),
      round: 1 - alone,
      nearer: v.dist / nearest0,
      yaw: v.yaw,
      at: [x, z],
      spread: spreads(c, y),
    };
  }
  /* the view that a move of the app's own is going to end in, and how many ms away that is: null when there is none, as in the reader's hand */
  const lastCam = cam.clone();
  function ahead() {
    const back = dive.ends;
    if (!up || !shown || (!flight && !back)) return null;
    const v = back ? back.view : to;
    const m = middle();
    aim(lastCam, v, m, flight?.lensTo || null);
    return { ...lensOf(v, m, lastCam, S.lift), left: 1000 * (back ? back.left : flight.secs - flight.t) };
  }
  /* the middle of where these places stand thickest, counting those no further than `r` from it */
  function thickest(on, r) {
    const squares = new Map();
    let most = null;
    for (const [x, z] of on) {
      const key = (Math.floor(x / r) + 4096) * 8192 + Math.floor(z / r) + 4096;
      const s = squares.get(key) || { x: 0, z: 0, n: 0 };
      if (!s.n) squares.set(key, s);
      Object.assign(s, { x: s.x + x, z: s.z + z, n: s.n + 1 });
      if (!most || s.n > most.n) most = s;
    }
    let c = [most.x / most.n, most.z / most.n];
    for (let i = 0; i < 4; i++) {
      const by = [0, 0, 0];
      for (const [x, z] of on) if (Math.hypot(x - c[0], z - c[1]) <= r) [by[0], by[1], by[2]] = [by[0] + x, by[1] + z, by[2] + 1];
      if (by[2]) c = [by[0] / by[2], by[1] / by[2]];
    }
    return c;
  }
  /* a painted thing leans towards us, more so when looked at from above, so its top on the screen is along that lean */
  const lean = () => (dive.on ? lerp(0.55, 1, dive.settled) : 0.55);
  function crown(q, y, H, c = cam) {
    const a = lean();
    V.setFromMatrixColumn(c.matrixWorld, 1).multiplyScalar(a);
    V.y += 1 - a;
    V.normalize();
    return pr(q[0] + V.x * H, y + V.y * H, q[1] + V.z * H, c);
  }
  /* where the middle of each of a building's bushes is on the screen (cutouts.js), for tests */
  function frontOf({ solid: { mesh, shape, heading }, q }) {
    /* its size, whatever it is squashed or stretched by just now */
    const to = (shape.deep * (mesh.scale.x + mesh.scale.y)) / 4;
    return [q[0] + Math.sin(heading) * to, q[1] + Math.cos(heading) * to];
  }
  function stretched(m) {
    if (!m.mesh) return 1;
    if (m.solid?.on) return m.solid.mesh.scale.y / (m.solid.mesh.scale.x || 1) || 1;
    const give = m.mesh.material.uniforms.give.value;
    return (1 + give) / (1 - give);
  }
  function bushSpots(m) {
    if (!m.bushes?.visible || !m.mesh.visible) return [];
    const { off, at } = m.bushes.geometry.attributes;
    const size = m.mesh.material.uniforms.pop.value;
    const [c, s] = m.mesh.material.uniforms.heading.value.toArray();
    V.setFromMatrixColumn(cam.matrixWorld, 0);
    const r = [V.x * c + V.z * s, V.z * c - V.x * s];
    return Array.from({ length: at.count }, (_, i) =>
      crown([m.q[0] + r[0] * off.getX(i) * size, m.q[1] + r[1] * off.getX(i) * size], dive.clear ? 0 : markHeight(m), (off.getY(i) + at.getW(i) * 0.3) * size));
  }
  /* the ground, or the top of the land that is raised, under a point of the screen as `v` sees it */
  const ground0 = () => (up ? S.lift : hover ? heightOf(townBy(hover)) : 0);
  /* and how high the land rests under a view of it */
  const high0 = () => (up ? S.lift : 0);
  function floor(x, y, v, out, m = off, high = ground0()) {
    const { w, h } = size();
    const across = ((x + m.x * v.free - w / 2) * 2 * TAN) / h;
    const tall = (-(y + m.y * v.free - h / 2) * 2 * TAN) / h;
    const [sp, cp] = [Math.sin(v.pitch), Math.cos(v.pitch)];
    const [sy, cy] = [Math.sin(v.yaw), Math.cos(v.yaw)];
    const deep = -tall * sp - cp;
    const far = (high - sp * v.dist) / Math.min(-0.05, tall * cp - sp);
    out[0] = v.x + sy * cp * v.dist + (across * cy + deep * sy) * far;
    out[1] = v.z + cy * cp * v.dist + (deep * cy - across * sy) * far;
    return out;
  }
  /* the view that puts all these points in the clear part of the screen, each with as many pixels above it as its fourth number says, filling this
     share of it and as far to the right of its middle. A fifth number: as many pixels below it. With `keep`, they are at the top of the part
     rather than in its middle, and `keep` stays within its share of the width and above its share of the height */
  function fit(points, yaw, pitch, share, keep = null) {
    const { h } = size();
    const a = area();
    const mean = (k) => points.reduce((s, p) => s + p[k], 0) / points.length;
    const v = { x: mean(0), z: mean(2), dist: 300, yaw, pitch, free: 1 };
    const around = (of) => {
      let b = [1e9, 1e9, -1e9, -1e9];
      for (const p of of) {
        const q = pr(p[0], p[1], p[2], probe);
        b = [Math.min(b[0], q[0]), Math.min(b[1], q[1] - (p[3] || 0)), Math.max(b[2], q[0]), Math.max(b[3], q[1] + (p[4] || 0))];
      }
      return b;
    };
    for (let i = 0; i < 14; i++) {
      aim(probe, v);
      const b = around(points);
      const c = keep?.length ? around(keep) : null;
      let k = Math.max((b[2] - b[0]) / (a.w * share[0]), (b[3] - b[1]) / (a.h * share[1]));
      if (c) k = Math.max(k, (c[2] - c[0]) / (a.w * PHONE_TOWN.painted[0]), (c[3] - b[1]) / (a.h * PHONE_TOWN.painted[1]));
      const per = (2 * v.dist * TAN) / h;
      /* how far what is seen is to move across, and no less than it takes to have all of `keep` in its part */
      let across = (b[0] + b[2]) / 2 - (a.x + a.w * (0.5 + (share[2] || 0)));
      if (c) {
        const spare = (a.w * (1 - PHONE_TOWN.painted[0])) / 2;
        const [least, most] = [c[2] - (a.x + a.w - spare), c[0] - (a.x + spare)];
        across = least > most ? (least + most) / 2 : clamp(across, least, most);
      }
      const dx = across * per;
      const dy = ((keep ? b[1] - a.y : (b[1] + b[3]) / 2 - (a.y + a.h / 2)) * per) / Math.sin(pitch);
      v.x += dx * Math.cos(yaw) + dy * Math.sin(yaw);
      v.z += -dx * Math.sin(yaw) + dy * Math.cos(yaw);
      v.dist *= lerp(1, k, 0.9);
    }
    return v;
  }
  /* with a mouse there is room for a building to rise and grow when it is pointed at */
  const edges = (still = always()) => [
    ...W.towns.flatMap((t) => t.poly.filter((_, i) => i % 6 === 0).map((p) => [p[0], 0, p[1]])),
    ...W.marks.map((m) => [m.stand[0], still ? m.H * m.scale * S.hoverPop : S.hoverLift + m.H * m.scale * S.hoverOne, m.stand[1]]),
  ];
  /* the painted buildings of a town where they stand raised: the corners of each, at their full size */
  const buildings = (t, yaw) => {
    /* a building leans back a little towards the camera (`crown`), and grows when a mouse points at it */
    const a = 0.55;
    const [x, y, z] = [-Math.sin(yaw) * Math.sin(TOWN_TILT) * a, Math.cos(TOWN_TILT) * a + 1 - a, -Math.cos(yaw) * Math.sin(TOWN_TILT) * a];
    const big = (0.55 * TOWN_POP * (always() ? 1 : S.townOne)) / Math.hypot(x, y, z);
    /* not the pubs and churches that come up once it stands: the view of a town is the same with them or without (locals.js) */
    return t.marks.filter((m) => !m.local).flatMap((m) => {
      const by = big * (m.small ?? 1);
      /* as they are without the owner's adjustments (buildings.js), or its still picture would no longer lie under the town */
      const [px, py] = m.k === 'station' ? m.unmoved || m.p : drawnMiddle({ ...m, scale: 1 }, m.unmoved || m.p);
      return [-0.4, 0.4].map((k) => [px + (k * m.W + x * m.H) * by, S.lift + y * m.H * by, py + z * m.H * by]);
    });
  };
  /* all that is painted on a raised town, to be kept in sight on a phone: its buildings, and the pubs, churches and the like that come up once
     it stands, known before they do (locals.js), but for one whose place is past the edge of the land, which is not shown. A public site out there (`exteriorSite`) is shown, on
     the unraised ground */
  const standingAt = (m, yaw) => {
    const spot = m.spot || m.real || (m.front || (m.along && m.k !== 'station') ? m.stand : m.p);
    /* as at the size it is without the owner's file, so that the view of a town is the same whatever that says of sizes */
    const at = m.k === 'station' ? spot : drawnMiddle({ ...m, scale: 1 }, spot);
    const high = TOWN_POP * m.H * 0.55 * (always() ? 1 : S.townOne);
    /* its foot as well as its roof: the foot is what goes behind the panel */
    const shape = SHAPES[m.id];
    const front = shape ? (Math.max(shape.wide, shape.deep) * high) / 2 : 0;
    return [-0.4, 0.4].flatMap((k) => [[0, front], [high, 0]].map(([up, near]) => [at[0] + k * m.shape * high * Math.cos(yaw) + near * Math.sin(yaw), (m.exteriorSite ? 0 : S.lift) + up, at[1] - k * m.shape * high * Math.sin(yaw) + near * Math.cos(yaw)]));
  };
  const keptInSight = (t, yaw) => [
    ...buildings(t, yaw),
    ...W.locals.filter((m) => m.town === t && !(m.k === 'station' && !m.exteriorSite && !inPoly(...m.p, t.poly))).flatMap((m) => standingAt(m, yaw)),
  ];
  /* one town where it stands raised, down to the foot of its land, with its buildings */
  const outline = (t, yaw) => {
    const pins = Math.min(size().w < PHONE_TOWN.under ? PHONE_TOWN.pins : PINS[0], area().h * PINS[1]);
    return [
      ...t.poly.filter((_, i) => i % 4 === 0).flatMap((p) => [
        [p[0], S.lift + TREETOP, p[1]],
        [p[0], S.lift, p[1], pins],
        [p[0], S.lift - DEPTH, p[1]],
      ]),
      ...buildings(t, yaw),
    ];
  };
  /* the view a raised town rests at */
  const townView = (t, pitch = TOWN_TILT) =>
    size().w < PHONE_TOWN.under
      ? fit(outline(t, YAW), YAW, pitch, PHONE_TOWN.fills, keptInSight(t, YAW))
      /* a wide screen has room for the rest among the land, but not for a public site off it */
      : fit([...outline(t, YAW), ...W.locals.filter((m) => m.town === t && m.exteriorSite).flatMap((m) => standingAt(m, YAW))], YAW, pitch, TOWN_FILLS);
  /* a view of the raised town as the app's pins are grouped by it (`lensOf`), whatever the camera does */
  function lensAt(v) {
    const m = middle();
    aim(lastCam, v, m, flight?.lensTo || null);
    return lensOf(v, m, lastCam, S.lift);
  }
  /* The view of the raised town from `dist` with the land at `mid` in the middle of the clear part, or as near to that as it may rest */
  function towards(mid, dist) {
    const a = area();
    const v = { ...rests, dist, pitch: leans(dist, 0) };
    const q = floor(a.x + a.w / 2, a.y + a.h / 2 + PIN / 2, v, [0, 0], middle(), S.lift);
    v.x += mid[0] - q[0];
    v.z += mid[1] - q[1];
    const { x, z } = bounds(v, { x: 0, z: 0 });
    return Object.assign(v, { x, z });
  }
  const middleOfAll = (on) => [0, 1].map((k) => (Math.min(...on.map((q) => q[k])) + Math.max(...on.map((q) => q[k]))) / 2);
  /* whether all of these, [x, z], are in the clear part with their pins as `v` sees them */
  function allSeen(on, v) {
    const [a, m] = [area(), middle()];
    aim(probe, v, m);
    return on.every(([x, z]) => {
      const [px, py] = pr(x, S.lift, z, probe);
      return px >= a.x + FROM_SIDES && px <= a.x + a.w - FROM_SIDES && py >= a.y + PIN && py <= a.y + a.h;
    });
  }
  /* The nearest view that has all of them so, with them in its middle; further off than the town rests where that takes it */
  function allIn(on) {
    const [a, m] = [area(), middle()];
    const mid = middleOfAll(on);
    const centred = (dist) => {
      const v = towards(mid, dist);
      for (let i = 0; i < 2; i++) {
        aim(probe, v, m);
        const at = on.map(([x, z]) => pr(x, S.lift, z, probe));
        const [cx, cy] = [0, 1].map((k) => (Math.min(...at.map((p) => p[k])) + Math.max(...at.map((p) => p[k]))) / 2);
        const from = floor(cx, cy, v, [0, 0], m, S.lift);
        const to1 = floor(a.x + a.w / 2, a.y + a.h / 2 + PIN / 2, v, [0, 0], m, S.lift);
        v.x += from[0] - to1[0];
        v.z += from[1] - to1[1];
      }
      return v;
    };
    let [near, far] = [nearest0, rests.dist * WIDER];
    for (let i = 0; i < 14; i++) {
      const dist = Math.sqrt(near * far);
      if (allSeen(on, centred(dist))) far = dist;
      else near = dist;
    }
    return centred(far);
  }
  /* From `dist` nearer, step by step, to the middle of them or to where they stand thickest, until `count` of the view's lens says three
     groups or pins (or `need`) stand in sight. Null where nothing nearer does */
  function parted(on, count, dist, need) {
    const a = area();
    const mid = middleOfAll(on);
    for (let d = dist; d > nearest0 * NEARER_STEP; d *= NEARER_STEP) {
      const from = Math.max(nearest0, d);
      const mids = [mid, thickest(on, (Math.min(a.w, a.h) * 0.4) / ppuAt(from))];
      const found = mids.map((to1) => towards(to1, from)).find((v) => count(lensAt(v)) >= need);
      if (found) return found;
    }
    return null;
  }
  /* The town that is chosen from: { slug, land: [x, z, ...], count(lens) }, of at least three places, or null. Its view, where the town at
     rest would not show all of them as three groups or pins: the nearest that has them all in sight where they then stand as three, or else
     nearer to where they stand as three */
  let chosen = null;
  function forChosen() {
    if (!chosen || visit || up?.slug !== chosen.slug) return null;
    const { land, count } = chosen;
    const on = Array.from({ length: land.length / 2 }, (_, i) => [land[i * 2], land[i * 2 + 1]]);
    const whole0 = count(lensAt(rests));
    if (whole0 >= 3 && allSeen(on, rests)) return null;
    const all = allIn(on);
    const shows = count(lensAt(all));
    return shows >= 3 ? all : parted(on, count, Math.min(all.dist, rests.dist) * NEARER_STEP, 3) || (shows > whole0 ? all : null);
  }
  /* the view it rests at, how far off that is, and the nearest a reader can come */
  const rests = { ...view };
  let room = 300;
  let nearest0 = 60;
  /* How much of a map's width and height the land takes, and how far to the right of the middle it is. A wide one has room
     beside it. On a narrow one the land comes first, unless the names are always there: two of them stand beside it where it
     is narrowest, and they are as large on any screen, so on a wider one the land has a larger share. There are two rows of
     them above and below it. The still picture that comes before this is put in the same place (`placesMapStillShare`,
     js/places-map.js) */
  const share = () => {
    const { w, h } = area();
    /* on a laptop the folded panel leaves a narrow middle between its two sides (js/places-map.js): the forest takes more of that, as the
       names and London have the sides as well */
    if (!phone()) return [clamp(560 / w, 0.62, 0.98), 0.94];
    if (w >= 560) return [0.62, 0.94];
    if (!always()) return [0.98, 0.97];
    return [clamp((phone() ? 2.61 : 2.35) - 666 / w, 0.4, 0.87), Math.min(0.88, Math.max(320 / h, 1 - 144 / h)), h > w * 1.5 ? 0.03 : 0.015];
  };
  /* The whole forest. Where it is wide, or a phone's screen is short (an iPhone in its browser), it rests that much higher, for London under
     the end of the Central line (names.js) */
  function forestView(pitch = S.tilt + (phone() ? 0.08 : 0)) {
    const { w, h } = area();
    const wide = w >= 560 || !phone();
    const under = wide ? 16 + clamp(h * 0.13, 83, 125) : always() && w >= 330 && h >= 420 && h < 640 ? 20 : 0;
    const end = under && toLondon(W)?.[0];
    const [across, down, aside] = share();
    /* on a tall phone that room is added to the forest's share of the height, not taken out of it, or London would make the forest smaller */
    return fit([...edges(), ...(end ? [[end[0], 0, end[1], 0, under]] : [])], YAW, pitch, [across, wide || h <= 464 ? down : Math.min(0.94, down + under / h), aside]);
  }
  /* the view that town `t` rests in once it stands raised, or without one all of the forest */
  const whole = (t, pitch) => (t ? townView(t, pitch) : forestView(pitch));
  /* The app's own places on the forest (its Community screen), [lon, lat] each. While it has given them (`owns`, even none) the forest keeps
     still under its pins: no town rises or is chosen, and none is named, as a name would choose nothing. `shot` is how they are all seen, which the camera rests at and goes back to; the
     whole forest is still as far as it goes */
  let owns = false;
  let mine = [];
  let shot = null;
  /* The town that all of those places are in, if one has them all. Come near enough to one town, it is raised among them as on its own
     page (`host.onNear`), and drawn well back from again the forest is. `keptUp`: the view that town was raised in */
  let sole = null;
  let keptUp = null;
  /* and the view of it that was left for one of its own pages */
  let leftAt = null;
  let nearAsked = '';
  /* the town that the app was asked for and that is not up yet: drawn well back from it, the app is told not to raise it */
  let townAsked = null;
  /* the reader's own zoom was the last to move it: the town meant is then the one it went about */
  let anchored = false;
  /* this much nearer than, or further off than, a town is framed from; and how far back a reader can draw from a town so raised */
  const [OWN_IN, OWN_OUT, OWN_PULL] = [1.1, 1.3, 1.6];
  const soleTown = () => townBy(sole);
  const framedAt = (t) => {
    const v = townView(t);
    return v.dist - S.lift / Math.sin(v.pitch);
  };
  function nearTown() {
    if (!owns || !host.onNear || tale.on || visit || flight || after || dive.on || opening || growth || shown !== 1 || grip.busy || gliding || eye === nearAsked) return;
    nearAsked = eye;
    if (!up) {
      /* as it is first seen, only the town that has all of them */
      const t = strayed ? W.townOf(anchored ? floor(grip.at[0], grip.at[1], leaned(view), [0, 0], middle(), 0) : [view.x, view.z]) : soleTown();
      if (t && (!strayed || view.dist <= framedAt(t) * OWN_IN)) host.onNear((townAsked = t).slug);
      else if (townAsked && view.dist > framedAt(townAsked) * OWN_OUT) host.onNear((townAsked = null));
      return;
    }
    townAsked = null;
    if (under0(view).far > Math.max(framedAt(up), keptUp?.t === up ? keptUp.far : 0) * OWN_OUT) host.onNear(null);
  }
  /* how much of the clear part of the screen they take, and the pixels a pin stands above and below its place */
  const OWN_FILLS = [0.78, 0.86];
  const OWN_PIN = [56, 16];
  function framed0() {
    const at = mine.map(([lon, lat]) => xy(lon, lat)).map(([x, z]) => [x, 0, z, ...OWN_PIN]);
    let pitch = rests.pitch;
    let v;
    for (let i = 0; i < 2; i++) {
      v = fit(at, YAW, pitch, OWN_FILLS);
      v.dist = Math.max(nearest0, v.dist);
      pitch = leans(v.dist, 0);
    }
    return v;
  }
  /* on the homepage the view is where the page has been scrolled to (story/), and `rests` where it starts from */
  function frame() {
    if (!tale.on || up) {
      tale.unrest();
      return resting();
    }
    if (!tale.rested(resting)) Object.assign(to, rests);
    tale.aim(to);
  }
  function resting() {
    Object.assign(rests, whole(up));
    room = rests.dist;
    farOff = up ? whole().dist : room;
    /* the land of a raised town is that much nearer the camera */
    nearest0 = Math.min(room * 0.8, (up ? S.lift / Math.sin(LEAN) : 0) + size().h / (2 * TAN * NEAREST[phone() ? 0 : 1]));
    if (owns && up && !visit) room = rests.dist * OWN_PULL;
    if (visit) {
      visit.view = spotted();
      visit.near = under0(visit.view).far;
      lead(0);
    }
    const near = forChosen();
    /* from further off than it rests, the reader's hand may stay there */
    if (near) room = Math.max(room, near.dist);
    shot = !up && mine.length ? framed0() : null;
    /* with little of the screen left clear, seeing them all can take a step further off than the whole forest */
    if (shot) room = Math.max(room, shot.dist);
    Object.assign(to, visit ? visit.view : near || shot || rests);
  }
  /* One place of the raised town that the camera has gone down to: { p, m, town, yaw, view, due }. `m` is its landmark, if it has one,
     `view` how it is seen, and `due` that the landmark
     has yet to hop. While the way there comes from outside the town the whole forest stands round it, and no town is `up` (`widen`) */
  let visit = null;
  /* What stands before the open building sinks while it is open and no directions are given, and comes back once it is not (cutouts.js
     `inFront`, detail.js). For another building it first comes back, then sinks for that one. `seen`: how wide and deep the building is from there, for
     a size of 1 (shaped.js `spread`) */
  const unblocked = { m: null, yaw: 0, run: 0, solid: false, seen: null };
  /* how long it takes to sink or to come back, in seconds, and how much of a thing's reach counts: what only touches its foot stays */
  const SINKS = 0.45;
  const REACHES = 0.85;
  function unblock(dt) {
    const { openAt, openBy } = close1.open;
    const want = visit?.look && !told && !dive.on && visit.view && visit.m?.mesh ? visit.m : null;
    const u = unblocked;
    const same = want === u.m && (!want || (visit.view.yaw === u.yaw && !!want.solid === u.solid));
    let done = openBy.value.w;
    if (!same && (!done || want === u.m || calm())) {
      u.m = want;
      close1.opened(want);
      if (want) {
        u.yaw = visit.view.yaw;
        u.run = REACHES / Math.tan(visit.view.pitch);
        u.solid = !!want.solid;
        u.seen = want.solid && SHAPES[want.id] ? spreadOf(want, u.yaw) : null;
      }
      if (calm()) done = 0;
    }
    const goal = want && want === u.m ? 1 : 0;
    done = calm() ? goal : clamp(done + (goal ? dt : -dt) / SINKS, 0, 1);
    if (done !== goal) stir = Math.max(stir, 1);
    openBy.value.w = done;
    const b = u.m;
    if (!b || !done) return;
    const unit = b.H * b.size * TOWN_POP;
    const solid = u.seen ? unit * (b.solid.shape.size ?? SHAPE_SIZE) : 0;
    const deep = u.seen ? u.seen.near * solid : 0;
    const [s, c] = [Math.sin(u.yaw), Math.cos(u.yaw)];
    openAt.value.set(b.q[0] + (s * deep) / 2, b.q[1] + (c * deep) / 2, s, c);
    openBy.value.set(u.seen ? (u.seen.across * solid) / 2 : (b.W * b.size * TOWN_POP) / 2, deep, u.run, done);
  }
  /* the land in the middle of a view of the raised town, and how far off that is */
  const under0 = (v, high = high0()) => {
    const by = high / Math.tan(v.pitch);
    return { x: v.x + Math.sin(v.yaw) * by, z: v.z + Math.cos(v.yaw) * by, far: v.dist - high / Math.sin(v.pitch) };
  };
  const over0 = ({ x, z, far }, yaw, pitch, high = high0()) => {
    const by = high / Math.tan(pitch);
    return { x: x - Math.sin(yaw) * by, z: z - Math.cos(yaw) * by, dist: far + high / Math.sin(pitch), yaw, pitch, free: 1 };
  };
  /* how it is seen: with its pin, or all of its landmark, in the middle of the clear part, as near as shows its street and the houses along it */
  function spotted() {
    const { p, m, yaw } = visit;
    const [a, mid] = [area(), middle()];
    const raisedFactor = (v) => {
      const ppu = ppuOf(v), town = a.w / TOWN_WIDE;
      const full = stature.fullSize(m, ppu, town);
      if (!m.realWidthMetres || m.flat) return full;
      const usual = stature.landmark(ppu, far, town, m.life, m.small);
      return stature.measuredSize(m, usual * full, ppu) / usual;
    };
    /* a tree, looked at: nearer than a hand can otherwise come */
    const tree = visit.look && !m && visit.cow === null;
    const at = (ppu, free = tree) => {
      const base = m?.exteriorSite ? 0 : high0();
      // Keep the exterior camera clear of the model as it frames a ground-level site.
      const shape = m?.outline?.shape;
      const exteriorRoom = m?.exteriorSite ? Math.max(m.fountain ? 0.75 : 2.5, (m.realWidthMetres || 0) * 7 / 111.2 * (shape ? Math.max(shape.wide, shape.deep, shape.high) / shape.wide : 1)) : 0;
      const dist = Math.max(m?.exteriorSite ? exteriorRoom : free ? 0 : nearest0, base / Math.sin(LEAN) + size().h / (2 * TAN * ppu));
      /* where it is drawn from that near, which is not on its spot */
      const stood = m ? standsAt(ppu) : p;
      const v = over0({ x: stood[0], z: stood[1], far: 0 }, yaw, leans(dist, 0), base);
      v.dist = dist;
      aim(probe, v, mid);
      const foot = pr(stood[0], base, stood[1], probe);
      const tall = m ? foot[1] - crown(stood, base, m.H * m.scale * stature.landmark(ppuOf(v), far, area().w / TOWN_WIDE, m.life, m.small) * TOWN_POP, probe)[1] : PIN;
      return { v, tall, stood };
    };
    let ppu = a.w / (tree ? LOOKING_TREE : visit.look ? LOOKING : SPOT)[phone() ? 0 : 1];
    for (let i = 0; m && i < 8 && at(ppu).tall > a.h * WHOLE; i++) ppu *= 0.85;
    let found = at(ppu);
    /* `W` is its width to its height, as it is painted. It is drawn larger than `tall`, which is its size from far off (stature.js `fullSize`), and
       by less than the camera comes nearer, so how near is found in a few steps */
    if (m && visit.look) {
      for (let i = 0, nearer = 1, from = ppuOf(found.v); i < 6; i++) {
        const drawn = found.tall * raisedFactor(found.v);
        const next = clamp(nearer * Math.min((a.h * LOOKED) / drawn, (a.w * LOOKED_WIDE) / ((drawn * m.W) / m.H)), 1, LOOKED_MOST[phone() ? 0 : 1]);
        if (Math.abs(next - nearer) < 0.02) break;
        nearer = next;
        found = at(from * nearer, true);
      }
    }
    const { v, tall, stood } = found;
    /* in a raised town it is drawn full size */
    const high = m && up ? tall * raisedFactor(v) : tall;
    if (tree || (m && visit.look)) nearest0 = Math.min(nearest0, v.dist);
    /* its foot goes half of its height below the middle */
    const q = floor(a.x + a.w / 2, a.y + a.h / 2 + high / 2, v, [0, 0], mid, m?.exteriorSite ? 0 : high0());
    v.x += stood[0] - q[0];
    v.z += stood[1] - q[1];
    return v;
  }
  /* ---------- the way there (guide.js) ---------- */
  const leader = guide();
  /* what the app says of it for this frame (`host.guide`): { you, way, heading, wide }, or null with no directions to give */
  let told = null;
  /* what it said when the walker or the phone last moved enough to count */
  let noted = null;
  /* the names of the towns are not there while the way crosses them: 1 is none of them */
  let hush = 0;
  /* The reader has gone out of the town whose place is open, or has come back into it: the others come up round it, or go, and it settles, while
     the camera draws out to all of the way, or in */
  function widen(wide) {
    rouse();
    const [was1, high] = [visit, high0()];
    if (wide && alone === 1) hush = 1;
    stage(wide ? null : was1.town);
    visit = Object.assign(was1, { from: null, held: false, tall: 0 });
    leader.forget();
    frame();
    fly(VISIT);
    if (flight) Object.assign(flight, { low: true, high: [high, high0()] });
    if (!wide) land.wanted ||= all;
    /* and when it has come to rest it is seen to as after any other move */
    landing();
  }
  /* where it turns round: the reader, or the place while they are not on this land */
  /* where the building of the open place stands, seen with `px` pixels to a map unit: it is not about its spot that it grows */
  function standsAt(px, led) {
    const { m } = visit;
    /* (with directions a station's place is framed, where the way ends) */
    if (!(m?.hold || m?.roadAnchor) || (led && m.k === 'station') || tale.on) return visit.p;
    const town = area().w / TOWN_WIDE;
    const large = stature.landmark(px, far, town, m.life, m.small) * stature.fullSize(m, px, town);
    const high = TOWN_POP * m.scale * m.H * ((!m.flat && m.outline.shape?.size) || stature.SHAPE_SIZE) * stature.measuredSize(m, large, px);
    if (m.roadAnchor) return roadPosition(m, high, px) || visit.p;
    const off = heldOff(m.hold, high, px);
    return [visit.p[0] + off[0], visit.p[1] + off[1]];
  }
  const turnsRound = () => (told?.you ? xy(...told.you) : visit.p);
  /* how high the place stands over its point on the screen, from this far: its pin, or all of its painted building */
  const tallOf = (far0) => (visit.m ? (visit.m.H * visit.m.scale * stature.landmark(size().h / (2 * TAN * far0), far, area().w / TOWN_WIDE, visit.m.life, visit.m.small) * TOWN_POP * size().h) / (2 * TAN * far0) : PIN);
  /* The end of a way that begins off this land: as much of it as lies near the place */
  const ending = (way) => {
    const i = way.findLastIndex((q) => Math.hypot(q[0] - visit.p[0], q[1] - visit.p[1]) > REACH[0]);
    return way.slice(i + 1);
  };
  /* Where the camera is to be while there are directions to the place that is open: `visit.view`, and `to` until a hand has taken it */
  function lead(dt) {
    const before = told;
    told = (visit && shown && !dive.on && host.guide?.()) || null;
    if (told && dt && !!told.wide === !!up) {
      /* what the app says is of the other view: a move, or a hand on the map, is over first */
      if (flight || grip.busy || staging) told = before;
      else return widen(told.wide);
    }
    if (!told) {
      noted = null;
      if (before) leader.forget();
      return;
    }
    if (worthDrawing(noted, told, xy)) {
      noted = told;
      rouse();
    }
    const wide = !up;
    const here = told.you ? xy(...told.you) : null;
    const at = here || visit.p;
    const other = !!before && visit.here !== !!here;
    if (visit.from !== told.way || visit.here !== !!here) {
      /* it turns round something else from now on */
      if (visit.here !== !!here) leader.forget();
      /* what lies beside the land is on the country round it, lower down */
      const way = told.way.map((q) => xy(...q)).map((q) => [...q, wide && !W.townOf(q)]);
      Object.assign(visit, { from: told.way, here: !!here, way: rounds(here ? way : ending(way)) });
    }
    const live = told.heading !== null && !visit.northUp;
    const yaw = visit.northUp ? headed(0, visit.yaw) : live ? headed(told.heading, visit.yaw) : visit.yaw;
    /* a phone that lies still says a little of something else all the time */
    if (Math.abs(yaw - visit.yaw) > 0.0009) visit.yaw = yaw;
    const a = area();
    const edge = Math.min(a.w, a.h) * CLEAR[0] + CLEAR[1];
    const f = size().h / (2 * TAN);
    /* lifted, the phone leans it back as far as a hand could from this far, and laid flat it looks as nearly straight down */
    const { lean } = told;
    const bent = (d, k) => (k === null ? leans(d + high0() / Math.sin(LEAN), 0) : lerp(HIGH, lerp(...LOW, nearness(d + high0() / Math.sin(LEAN))), k));
    /* a phone that has only now said how it is held takes the view there softly */
    if (before && visit.tall && (before.lean === null) !== (lean === null)) visit.bend += bent(visit.tall, before.lean) - bent(visit.tall, lean);
    visit.bend = Math.abs(visit.bend) < 1e-4 || calm() ? 0 : visit.bend * Math.exp(-5 * dt);
    const pitch = (d) => bent(d, lean) + visit.bend;
    const lens = {
      f,
      pitch,
      near: visit.near,
      far: wide ? rests.dist * WIDEST : here ? Math.max(visit.near, under0(rests).far) : visit.near * REACH[1],
      room: { w: a.w / 2 - edge, t: a.h / 2 - edge, b: a.h / 2 - edge },
      key: `${a.x},${a.y},${a.w},${a.h}`,
    };
    /* seen from above that is as if it were so much nearer */
    const by = wide ? DEPTH / Math.tan(pitch(visit.tall || visit.near)) : 0;
    const nearer = [Math.sin(visit.yaw) * by, Math.cos(visit.yaw) * by];
    const points = visit.way.map(([x, z, low]) => (low ? [x - at[0] + nearer[0], z - at[1] + nearer[1], 4] : [x - at[0], z - at[1], 4]));
    const [px, py] = standsAt(size().h / (2 * TAN * (visit.tall || visit.near)), true);
    points.push([px - at[0], py - at[1], tallOf(visit.tall || visit.near)]);
    if (here) points.push(wide && !youOn ? [...nearer, YOU_TALL] : [0, 0, YOU_TALL]);
    const now = leader.step(dt, { points, at, yaw: visit.yaw, live, wide, lens, calm: calm() });
    visit.tall = now.far;
    const p = pitch(now.far);
    const [right, back] = middleOf(now, f, p);
    const [s, c] = [Math.sin(visit.yaw), Math.cos(visit.yaw)];
    visit.view = over0({ x: at[0] + right * c + back * s, z: at[1] - right * s + back * c, far: now.far }, visit.yaw, p);
    if (visit.free) return;
    /* the first directions, or the compass, have only now come, or have gone */
    if (dt && (!before || other || live !== (before.heading !== null && !visit.northUp)) && !flight) visit.held = true;
    Object.assign(to, visit.view);
  }
  /* The view goes with the reader, frame by frame. After a finger that held it still, or with directions or a compass that have only now come, in one ease */
  function escorted() {
    if (!visit.held) return void Object.assign(view, to);
    visit.held = false;
    if (Math.abs(view.yaw - to.yaw) < 0.01 && Math.abs(view.dist / to.dist - 1) < 0.01) return;
    fly(TURN_IN);
    if (flight) flight.low = true;
  }
  /* a hand on it takes it as soon as that has moved it: it stays as it was turned, and goes nowhere by itself until it is led back */
  const was = { ...view };
  function taken() {
    if (!told || visit.free) return;
    visit.held = true;
    const [a, b] = [under0(view), under0(was)];
    visit.free = Math.abs(Math.log(a.far / b.far)) > 0.01 || Math.hypot(a.x - b.x, a.z - b.z) * ppuAt(b.far) > 6 || Math.abs(view.yaw - was.yaw) > 0.03 || Math.abs(view.pitch - was.pitch) > 0.03;
  }
  /* Pixels of the page to a map unit: with all of the forest in view, and on the land as it is seen now. What everything's
     size goes by (stature.js) */
  let farOff = 300;
  let far = 4;
  /* and with one town in view, which is about this many units wide */
  const TOWN_WIDE = 48;
  let framed = 8;
  const ppuAt = (dist) => size().h / (2 * TAN * dist);
  const ppuOf = (v) => ppuAt(Math.max(0.5, v.dist - (alone * S.lift) / Math.sin(Math.max(0.3, v.pitch))));
  const ppuNow = () => ppuOf(view);
  let ppu = 4;
  function sizing(dt) {
    const f = calm() || !shown || fade < 0.3 ? 1 : 1 - Math.exp(-7 * dt);
    const whole = ppuAt(farOff);
    far = lerp(far, whole, f);
    /* a panel that has been moved changes how large they are, until it has settled */
    stir = Math.max(stir, Math.abs(far / whole - 1) * 30);
    framed = lerp(framed, area().w / TOWN_WIDE, f);
    ppu = ppuNow();
  }
  /* From where a town by itself rests, and on the forest as near as that, the edge of the land is drawn in, evenly with the camera */
  const coming = (v) => clamp(Math.log(ppuOf(v) / Math.max(framed, up ? lerp(framed, ppuOf(rests), alone) : 0)) / Math.log(THIN), 0, 1);
  function thinning() {
    const k = coming(view);
    const tall = DEPTH * ppuNow() * Math.cos(view.pitch);
    lip.value.set(clamp(Math.pow(LIP[phone() ? 0 : 1] / tall, smooth(0, 1, k)), 0, 1), k);
    /* and the country far under a raised town fades with it. Its lines fade where its land is cut, as they do at the ends of the map */
    kit?.beyond.calm(up ? k * alone : 0);
    fades(W, up, alone, smooth(0.1, 0.7, k));
  }
  /* the view a place was opened from, seen from close to: Back goes there */
  let resume = null;
  /* the way back up that was set off last ends in that view */
  let resumed = false;
  const homeward = () => {
    frame();
    resumed = !!resume && !up;
    if (resumed) Object.assign(to, resume);
    resume = null;
    return { ...to };
  };

  /* ---------- in the reader's hands ---------- */
  /* how near it is: 0 with all of it in view and 1 at the nearest */
  const nearness = (dist) => clamp(Math.log(room / dist) / Math.log(room / nearest0), 0, 1);
  /* with less of it in view a town does not move as far when it is pointed at */
  const roomy = () => clamp(1 - 2.2 * nearness(view.dist), 0, 1);
  const rim = W.towns.map((t) => t.poly.filter((_, i) => i % 3 === 0));
  /* half the size of all the land */
  const half = [(Math.max(...W.towns.map((t) => t.box[2])) - Math.min(...W.towns.map((t) => t.box[0]))) / 2, (Math.max(...W.towns.map((t) => t.box[3])) - Math.min(...W.towns.map((t) => t.box[1]))) / 2];
  /* How much of the clear part of the screen is land at least, from close to, over a raised town. What is near the middle counts for more
     (shore.js): with a straight edge across the screen this much is three quarters of it */
  const LAND_SHARE = 0.875;
  /* `out`, the ground in the middle of a view, moves inland until there is as much land in view. `over`: how near that is, 0 to 1 */
  function keepOver(v, out, over) {
    const a = area();
    const per = ppuOf(v);
    const [w, d] = [a.w / 2 / per, a.h / 2 / per / Math.sin(v.pitch)];
    const [c, n] = [Math.cos(v.yaw), Math.sin(v.yaw)];
    const [wide, deep] = [Math.hypot(c * w, n * d), Math.hypot(n * w, c * d)];
    up.shore ||= shore([up.poly], up.box);
    let least = LAND_SHARE * smooth(0, 1, over);
    /* A phone's deliberate edge pan can show beyond the rim, but not leave the town in a thin corner of the clear view.
       Limit the required share to what the town's own centre can supply at this scale (some towns are long and narrow). */
    if (phoneTownEdges() && nextPan) {
      const { x, z } = under0(rests);
      least = Math.min(Math.max(0.56, least * 0.72), up.shore.share(x, z, wide, deep));
    }
    /* a place that is open near the edge stays in the middle, and there is as much land in view as that leaves */
    if (visit) {
      if (told && !visit.free) return;
      const by = S.lift / Math.tan(visit.view.pitch);
      least = Math.min(least, up.shore.share(visit.view.x + Math.sin(visit.view.yaw) * by, visit.view.z + Math.cos(visit.view.yaw) * by, wide, deep));
    }
    up.shore.inland(out, wide, deep, least);
  }
  /* one smooth move to [x, z] on the land of the town `t`, or of the forest (null). False while it is not what shows */
  function goesTo(at, t) {
    if (!live() || (up && (up !== t || staging))) return false;
    nextPan = false;
    grip.clear();
    if (visit) visit.free = true;
    const [a, m, high] = [area(), middle(), t ? heightOf(t) : ground0()];
    const dist = clamp(Math.min(view.dist, room * 0.4), nearest0, room);
    const v = { ...view, dist, pitch: leans(dist, view.pitch - leans(view.dist, 0)) };
    const q = floor(a.x + a.w / 2, a.y + a.h / 2, v, [0, 0], m, high);
    v.x += at[0] - q[0];
    v.z += at[1] - q[1];
    const { x, z } = bounds(v, { x: 0, z: 0 });
    Object.assign(to, v, { x, z });
    fly(NEARER);
    changed();
    return true;
  }
  /* the nearest place to `v` that it may rest over: on the land or not far from it, and with all of it in view in the middle */
  function bounds(v, out) {
    /* the land in the middle of the view, which is nearer than what is behind it at the foot of a raised one */
    const by = up ? S.lift / Math.tan(v.pitch) : 0;
    const x = v.x + Math.sin(v.yaw) * by;
    const z = v.z + Math.cos(v.yaw) * by;
    let near2 = 1e9;
    out.x = x;
    out.z = z;
    for (const t of W.towns) {
      if (up && t !== up) continue;
      if (inPoly(x, z, t.poly)) {
        near2 = 0;
        out.x = x;
        out.z = z;
        break;
      }
      const p = rim[t.i];
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const dx = p[i][0] - p[j][0];
        const dz = p[i][1] - p[j][1];
        const u = clamp(((x - p[j][0]) * dx + (z - p[j][1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const d = Math.hypot(p[j][0] + dx * u - x, p[j][1] + dz * u - z);
        if (d >= near2) continue;
        near2 = d;
        out.x = p[j][0] + dx * u;
        out.z = p[j][1] + dz * u;
      }
    }
    const q = Math.min(1, v.dist / room);
    const over = coming(v);
    const spare = up ? (1 + 8 * q * q) * (1 - over) : 3 + 34 * q * q;
    if (near2 <= spare) {
      out.x = x;
      out.z = z;
    } else {
      out.x += ((x - out.x) * spare) / near2;
      out.z += ((z - out.z) * spare) / near2;
    }
    if (up && (over > 0 || (phoneTownEdges() && nextPan))) keepOver(v, out, over);
    out.x += v.x - x;
    out.z += v.z - z;
    const wide = up ? (up.box[2] - up.box[0]) / 2 : half[0];
    const deep = up ? (up.box[3] - up.box[1]) / 2 : half[1];
    /* where the app's own places are seen from is somewhere it may be */
    const own = !up && shot ? shot : rests;
    /* The whole town used to spring straight back on any pan at q=1. Narrow standalone towns can instead reach their own rim,
       still constrained by shoreline and centre-to-rim distance above; this is never a pan into a different town. */
    const reach = phoneTownEdges() ? 1 : 1 - q;
    out.x = clamp(out.x, Math.min(own.x, rests.x - reach * (wide + 12)), Math.max(own.x, rests.x + reach * (wide + 12)));
    out.z = clamp(out.z, Math.min(own.z, rests.z - reach * (deep + 22)), Math.max(own.z, rests.z + reach * (deep + 22)));
    out.near = nearest0;
    out.far = room;
    return out;
  }
  /* is any of a town's land in the clear part of the screen, a little way in from its edge? */
  const corners = Array.from({ length: 4 }, () => [0, 0]);
  const cornersAt = { key: '' };
  function insight(t) {
    if (cornersAt.key !== eye) {
      const a = area();
      const [l, r, u, d] = [a.x + 22, a.x + a.w - 22, a.y + 22, a.y + a.h - 22];
      floor(l, u, view, corners[0]);
      floor(r, u, view, corners[1]);
      floor(r, d, view, corners[2]);
      floor(l, d, view, corners[3]);
      cornersAt.key = eye;
    }
    const inside4 = ([x, z]) => corners.every(([a, b], i) => {
      const [c, e] = corners[(i + 1) % 4];
      return (c - a) * (z - b) - (e - b) * (x - a) > 0;
    });
    return inPoly(view.x, view.z, t.poly) || rim[t.i].some(inside4);
  }
  /* the opening can be stopped while it still looks straight down: from there it is only tilted lower */
  let steep = HIGH;
  const leans = (dist, bend) => {
    const n = nearness(dist);
    return clamp(lerp(rests.pitch, LEAN, n) + bend, lerp(...LOW, n), steep);
  };
  const grip = hands({ view, edges: bounds, pitch: leans, ground: (x, y, v, out) => floor(x, y, leaned(v), out), size, tan: TAN, calm });
  /* the reader has moved the camera from where it rests: the app has a way back on the screen for as long */
  let strayed = false;
  /* from the one place it had gone down to: as far as shows */
  const wandered = (v, rest) => {
    const [a, b] = [under0(v), under0(rest)];
    return Math.abs(Math.log(a.far / b.far)) > 0.12 || (!grip.busy && (Math.hypot(a.x - b.x, a.z - b.z) * ppuAt(b.far) > 36 || Math.abs(v.yaw - rest.yaw) > 0.08 || Math.abs(v.pitch - rest.pitch) > 0.08));
  };
  function stray() {
    /* where the page has gone to is where the camera is to be */
    if (tale.on) return;
    /* where it is going, when it is on its way there by itself: a panel that opens takes the whole forest with it */
    const rest = visit?.view || rests;
    const v = flight?.home ? rest : to;
    const now =
      shown === 1 && !dive.on && !opening && !(flight && !flight.home) &&
      (visit ? visit.free || (!told && wandered(v, rest)) : owns && keptUp && keptUp.t === up ? keptUp.byReader || wandered(v, keptUp.view) : !up && shot ? wandered(v, shot) : v.dist < room * 0.94 || (!grip.busy && (Math.hypot(v.x - rests.x, v.z - rests.z) > room * 0.02 || Math.abs(v.yaw - rests.yaw) > 0.08 || Math.abs(v.pitch - rests.pitch) > 0.08)));
    if (now === strayed || (grip.busy && !now)) return;
    strayed = now;
    host.onAway?.(now ? up?.slug || 'forest' : null);
  }

  /* The camera's way from one framing to another, with an even start and a soft end. `to` can change on the way (a panel
     that opens): it still ends there */
  let flight = null;
  function fly(secs, home = false, lensTo = null) {
    anchored = false;
    /* the shortest way round from however far it has been turned */
    const turns = Math.round((view.yaw - to.yaw) / (2 * Math.PI)) * 2 * Math.PI;
    view.yaw -= turns;
    flight = calm() ? null : { from: { ...view }, t: 0, secs, home, lensFrom: handoffLens, lensTo };
    if (calm()) { Object.assign(view, to); handoffLens = lensTo; }
  }
  function flying(dt) {
    flight.t += dt;
    const u = Math.min(1, flight.t / flight.secs);
    const e = ease(u);
    const { from } = flight;
    for (const k of PARTS) view[k] = lerp(from[k], to[k], e);
    view.dist = from.dist * Math.pow(to.dist / from.dist, e);
    handoffLens = mixLens(flight.lensFrom, flight.lensTo, e);
    if (flight.low) lower(from, e);
    if (u >= 1) {
      handoffLens = flight.lensTo;
      flight = null;
      Object.assign(view, to);
    }
  }
  /* Down to one place, or back up from it. That place goes straight over the screen to its middle, or from there, and never off
     to a side on the way, as it would if the land and the distance went evenly each by itself */
  function lower(from, e) {
    const [h0, h1] = flight?.high || [high0(), high0()];
    const [a, b] = [under0(from, h0), under0(to, h1)];
    const far = a.far * Math.pow(b.far / a.far, e);
    const aNorm = a.far / focal(flight.lensFrom), bNorm = b.far / focal(flight.lensTo), fNorm = far / focal(handoffLens);
    const w = bNorm < aNorm ? 1 - ((1 - e) * fNorm) / aNorm : (e * fNorm) / bNorm;
    // The ground stays under the same point as we move from screen centre to the clear part of the panel.
    // over0's default free=1 would otherwise jump to the panel's centre on the very first frame.
    const free = view.free;
    Object.assign(view, over0({ x: lerp(a.x, b.x, w), z: lerp(a.z, b.z, w), far }, view.yaw, view.pitch, lerp(h0, h1, e)), { free });
  }

  /* ---------- the pieces that follow the camera ---------- */
  let hover = null;
  /* the town whose row in the app's list is pointed at: it is up as if the mouse were on it */
  let listed = null;
  let hoverAt = 0;
  let dwelt = null;
  let press = null;
  /* the building or cow under the pointer */
  let one = null;
  /* where the pointer was when it came on to that */
  let caught = null;
  let now = 0;
  let wind = 0;
  /* the homepage's reader has stopped all that moves by itself: it stands where it is, and goes on from there */
  let halted = false;
  let finished = null;
  /* 0 hidden, 1 shown, heading for `shown` */
  let fade = 0;
  let shown = 0;

  /* what to do once the move into or out of the app's map is over: something else was chosen on the way */
  let after = null;

  const finish = (value) => {
    const f = finished;
    finished = null;
    f?.(value);
  };
  const dive = dives({
    scene,
    R,
    cam,
    view,
    size,
    host,
    calm,
    homeward,
    groundHeight: (slug) => { const t = townBy(slug); return t ? heightOf(t) : 0; },
    homeHeight: high0,
    /* on the app's map the scene stays as glass, or there is nothing left of it but the building whose page has opened */
    landed(o) {
      letLandGo();
      shown = 0;
      if (!o.mark || calm()) fade = 0;
    },
    left: () => kit.label.forget(),
  });

  /* ---------- one town, or all of them ---------- */
  /* the town that stands raised by itself, and since when; null while the whole forest does */
  let up = null;
  let upAt = 0;
  /* how much of the way it is from the one to the other: the names, and the lines at a town's edges, go by it */
  let alone = 0;
  /* how much of a town's land shows on its way up or down: the rest of it has faded into the country round it */
  const shows = (a) => smooth(0, a.rising ? 0.2 : 0.45, a.stand);
  /* a town, or the country between them, is still on its way up or down */
  let staging = false;
  /* The others drop away in a ripple from the one that was chosen, or come back up round it. `now`: at once, unseen */
  const later = (o, [x, y]) => Math.max(0, Math.hypot(o.c[0] - x, o.c[1] - y) - BESIDE) * RIPPLE[1];
  function stage(t, at) {
    const hub = t || up;
    /* the next towns' names go at once: they were placed round the town that stood */
    if (t !== up) {
      nextOn?.clear();
      nextPan = false;
    }
    up = t;
    visit = null;
    stoodAt = null;
    upAt = now;
    going = null;
    /* it is seen from far off still, however ready its streets are */
    if (t && !at && !(t.near > 0.05)) t.arrive = 0;
    hover = listed = named = press = one = caught = null;
    forget();
    if (!t) kit?.fleet.keepTo(null);
    for (const o of W.towns) {
      const a = anim[o.i];
      /* there at once, its buildings are on their places */
      if (at) for (const m of o.marks || []) m.side = undefined;
      a.wait = at || o === hub || !hub ? 0 : t ? Math.hypot(o.c[0] - hub.c[0], o.c[1] - hub.c[1]) * RIPPLE[0] : later(o, hub.c);
      a.rising = false;
      if (at) {
        const there = (!t || o === t) && !awaited(o) ? 1 : 0;
        Object.assign(a, { stand: there, out: there, speed: 0, y: 0, v: 0 });
      }
    }
    bridge.wait = at ? 0 : 60;
    if (at) {
      bridge.stand = t || !begun ? 0 : 1;
      alone = t ? 1 : 0;
      kit?.fleet.keepTo(t);
    }
    kit?.lamp.focus(at && t ? t.box : null, S.lift + 16);
    staging = !at;
    land.stale = true;
  }
  /* Out of the app's map: the land is there under it, and everything on it is still to spring up, the nearest to `hub` first */
  function buried(hub) {
    for (const t of up ? [up] : W.towns) {
      Object.assign(anim[t.i], { out: 0, speed: 0, rising: false, wait: up ? LEAP : later(t, hub), kick: up ? LEAP_KICK : S.outKick });
      for (const m of t.marks || []) Object.assign(m, { pop: 0, speed: 0 });
    }
    staging = true;
  }
  /* a move of the 3D view's own is over: it is where it is going to stay */
  function arrived() {
    if (up) {
      kit.lamp.focus(up.box, S.lift + 16);
      land.stale = true;
      detail(up).catch(ignore);
    } else refine();
    if (visit?.due && !calm()) nudge(visit.m, S.markKick);
    if (visit) visit.due = false;
    finish(true);
  }
  /* where the reader is, on whichever piece of land that is */
  let youOn = null;
  let stoodAt = '';
  /* as the app glides from one fix to the next */
  function walking() {
    const fix = host.you();
    if (stoodAt !== (fix ? `${fix.lon},${fix.lat}` : '')) standHere();
  }
  function standHere() {
    const { you } = kit;
    const fix = host.you();
    stoodAt = fix ? `${fix.lon},${fix.lat}` : '';
    if (!fix) return you.place(null);
    const p = xy(fix.lon, fix.lat);
    const t = W.townOf(p);
    /* only on or beside the land: further off it would stand in open country a long way from anything, unless the way from there is shown */
    if (!t && !(visit && !up) && !W.towns.some((o) => distLine(...p, o.poly, true) < 6)) return you.place(null);
    you.place(p, t ? groups[t.i] : scene, t ? 0 : DEPTH);
    youOn = t || null;
  }

  /* ---------- the opening: the towns spring up out of the flat land (opening.js) ---------- */
  /* the camera's way, for as long as nobody else moves it */
  let opening = null;
  /* The clock that everything grows by, in seconds: `t` now, and how fast it runs. `still`: it stands at the start, for the still
     picture of that. Null once everything is up */
  let growth = null;
  /* all of the land from straight above with north at the top, as much of the screen as it has at rest */
  const lying = () => W.towns.flatMap((t) => rim[t.i].map(([x, z]) => [x, FLAT, z]));
  /* never from nearer than the forest rests at, which may keep room for London */
  const above = () => {
    const v = fit(lying(), 0, Math.PI / 2, share());
    return { ...v, dist: Math.max(v.dist, to.dist) };
  };
  function begin(still) {
    births(W);
    growth = { t: 0, rate: 1, still };
    opening = { from: above(), to: { ...to } };
    Object.assign(view, opening.from);
    for (const t of W.towns) t.sprung = false;
    for (const m of W.marks) Object.assign(m, { pop: 0, speed: 0 });
    veil = 0;
  }
  function grow(dt) {
    if (growth.still) dt = 0;
    growth.t += dt * growth.rate;
    if (opening) {
      /* a panel that has changed size since moves where it ends, and not at a stroke */
      const f = 1 - Math.exp(-S.follow * dt);
      for (const k of ['x', 'z', 'dist', 'yaw', 'pitch']) opening.to[k] = lerp(opening.to[k], to[k], f);
      between(opening.from, opening.to, growth.t, view);
    }
    for (const t of W.towns) {
      const age = growth.t - t.born;
      t.sprouts.value.z = age;
      if (age <= 0 || t.sprung) continue;
      t.sprung = true;
      stirred(t, t.c, S.trees * 0.4);
    }
    if (growth.t >= OPENING.length) allUp();
  }
  /* everything is up, or on its way there by itself */
  function allUp() {
    opening = growth = null;
    for (const t of W.towns) if (t.sprouts) t.sprouts.value.z = 99;
  }
  /* the reader takes the camera from wherever it has got to, and what still lies flat springs up at once */
  function takeOver() {
    if (!opening) return false;
    opening = null;
    const late = Math.max(0, W.towns.reduce((v, t) => Math.max(v, t.born), 0) - growth.t);
    growth.t += late;
    for (const t of W.towns) t.born = Math.min(growth.t, t.born + late);
    for (const m of W.marks) m.born = Math.min(growth.t + OPENING.next * (1 + m.order / 2), m.born + late);
    growth.rate = OPENING.hurry;
    steep = Math.max(HIGH, view.pitch);
    Object.assign(to, view);
    refine();
    finish(true);
    return true;
  }
  /* how much of the names there is, on their way in as it settles */
  let veil = 1;
  const show = (o, on) => {
    if (o.visible !== on) o.visible = on;
  };
  const opacity = (el, v) => {
    if (el.shownAt === v) return;
    el.shownAt = v;
    el.style.opacity = v;
  };
  const PARTS = ['x', 'z', 'yaw', 'pitch', 'free'];
  /* how narrow the railway was as its shadow was last drawn */
  let cast = 0;
  /* the station buildings that are there now, for the buses to wait behind (buses.js) */
  function stationed() {
    const out = [];
    for (const m of W.marks) {
      if (m.k !== 'station' || !m.mesh?.visible || !m.foot) continue;
      const line = (m.over > 0.5 ? m.rails.far : m.rails.near).find((l) => l.n === m.along);
      if (!line) continue;
      const at = { q: m.q, foot: m.foot, half: (m.W * m.size * Math.min(1, m.pop)) / 2, off: line.off, rails: -Math.abs(away(line, ...m.q)) };
      /* one that stands as a 3D shape takes what its shape does: along its line, and how far from it */
      if (m.solid?.on) {
        const far = (way) => Math.max(...shapeBox(m).map(([x, , z]) => (x - m.q[0]) * way[0] + (z - m.q[1]) * way[1]));
        Object.assign(at, { half: far(at.foot), reach: Math.max(far(at.off), 0) });
      }
      out.push(at);
    }
    return out;
  }
  /* the railway and the trains */
  function running(dt, living, lapse) {
    const { rails, fleet, buses } = kit;
    /* a town's own share of this is in `stands` on the way out of the app's map */
    const there = dive.on ? 1 - dive.gone : 1;
    if (growth) bridge.y = FLAT * (1 - LAND.at(growth.t - OPENING.bridge));
    else bridge.y = calm() || bridge.y > -0.01 ? 0 : bridge.y * Math.exp(-14 * dt);
    const down = bridge.y - sunk(bridge.stand);
    links.position.y = down;
    show(links, there > 0.01 && bridge.stand > 0);
    /* how far the trains go on in this frame */
    let gone = 0;
    /* a stopped train still comes to where the page wants it */
    if (!calm() && !tale.asleep && !(growth && growth.t < OPENING.trains[0])) {
      /* The trains and buses go by the clock, however few frames a second are drawn: the trains in short steps, so that none
         runs past a station, and the buses, which are real, whether or not the scenery sleeps */
      const late = dt ? (lapse * S.speed) / dt : 0;
      gone = (halted ? dt : living) * late;
      for (let left = gone; left > 0; left -= STEP) fleet.drive(Math.min(STEP, left), halted);
      buses.drive(lapse, halted);
    } else if (calm() && host.stopped) {
      /* a homepage's reader who comes to want no movement has the buses stand as for one who has stopped it */
      buses.drive(0, true);
    }
    const slim = tale.rails(slimOf(ppu));
    const out = plain ? 0 : there * (growth ? smooth(...OPENING.trains, growth.t) : 1);
    const big = tale.train(stature.train(ppu, far, framed));
    W.flat = 1 - smooth(0, 0.8, stature.mapped(ppu, far, framed));
    fleet.place(() => out, stands, slim, big);
    bridging = rails.narrow(slim, stature.mapped(ppu, far, framed), big, ppu, insight, (t, x, z) => sees(x, heightOf(t), z) !== false);
    buses.place(out, stands, tale.bus(big), slim, ppu, stationed(), tale.calls(sees), rails.bus, tale.kerb, rails.deck);
    rails.fade(there);
    /* the level crossing's arms fall for a train and rise after it. Nothing is worked out where they are not to be seen */
    const arms = rails.arms();
    const watched = !!arms && sees(arms[0], heightOf(arms[2]), arms[1]) !== false;
    barriers(watched, watched && fleet.due(calm() ? 0 : barriersDown() === 1 ? HOLD : WARNING), gone, calm());
    veil = growth ? come(OPENING.names, growth.t) : calm() ? 1 : tale.asleep ? 0 : Math.min(1, veil + dt / CHANGE);
    opacity(over, (tale.alone ? 1 : tale.names) * fade * (dive.on ? 1 - smooth(0, 0.12, dive.p) : 1));
  }
  /* the still picture of a town is without its trains and cows: they are somewhere else by the time the live one comes in over it */
  let plain = false;
  /* how far down something is that has this much of it left */
  const sunk = (stand) => DOWN * Math.pow(1 - stand, 1.5);

  /* ---------- moving things ---------- */
  const matrix = new T.Matrix4();
  /* how much of a town's own things is there over the app's map, or on the way to it: going as another town's come */
  const present = (t) => (dive.on ? (t.here || 0) * dive.remains : 0);
  const toward = (v, goal, dt) => (calm() || !fade ? goal : clamp(v + Math.sign(goal - v) * (dt / FADE), Math.min(v, goal), Math.max(v, goal)));
  function graze(dt, living, k) {
    let done = false;
    for (const h of W.herds) {
      h.there = toward(h.there, h.going || tale.sought ? 0 : 1, dt);
      done ||= h.going && !h.there;
      const own = present(h.town);
      const e = own ? dive.settled : 0;
      const real = tale.cows(stature.cow(ppu, far, framed), h.H * h.size * ppu);
      /* the homepage's own stand so tall from near, and are drawn larger only while they are what a search has found */
      const scale = h.made ? Math.max(h.made / h.H, tale.found(h.H * ppu)) * things3d(h.town) * h.there : (own ? lerp(real * h.size, COW[phone() ? 0 : 1] / (h.H * k), e) * own : dive.clear ? 0 : real * h.size * things3d(h.town)) * (plain ? 0 : h.there);
      const on = scale > 0.01;
      show(h.mesh, on);
      show(h.shade, on);
      h.life.sight(on && sees(h.q[0], heightOf(h.town), h.q[1], 0.2));
      if (!on) continue;
      if (calm()) h.life.draw(tale.loose(real));
      else h.life.step(living, view.yaw, tale.loose(real));
      h.dx = (h.c[0] - h.q[0]) * e;
      h.dy = (h.c[1] - h.q[1]) * e;
      h.scale = scale;
      const { at, cell, more } = h.mesh.geometry.attributes;
      const n = h.life.cows.length;
      for (let i = 0; i < n; i++) {
        const c = h.life.cows[i];
        const open = !!visit && visit.cow === c.serial && visit.town === h.town;
        const mine = one?.cow === c && !open;
        /* the cow whose page is open grazes where she stands, by her pin, and goes back to her own ways when it is left */
        if (!h.going) c.hold = toward(c.hold || 0, open ? 1 : 0, dt);
        if (open && !h.going) {
          c.at = visit.p;
          c.to = null;
          c.do = 'graze';
          c.left = 2;
        }
        if (c.hold) for (const k of [0, 1]) c.q[k] = lerp(c.q[k], c.at[k], smooth(0, 1, c.hold));
        if (mine) {
          c.do = 'look';
          c.left = 0.7;
          c.to = null;
          c.frame = 8;
        }
        const big = open ? CHOSEN : mine ? 1.7 : 1;
        c.big = calm() ? big : lerp(c.big || 1, big, 1 - Math.exp(-14 * dt));
        c.there = c.hold ? 1 : Math.max(e, h.life.there(c, tale.many(real)));
        const H = h.H * c.k * c.big * scale * c.there;
        at.setXYZW(i, c.q[0] + h.dx, -0.013 * H, c.q[1] + h.dy, H);
        more.setXYZ(i, (H * 4) / 3, c.tone, c.face);
        cell.setXYZW(i, (c.frame % 4) / 4, 1 - (Math.floor(c.frame / 4) + 1) / 3, 0.25, 1 / 3);
        h.shade.setMatrixAt(i, matrix.makeScale(H * 0.52, 1, H * 0.2).setPosition(c.q[0] + h.dx + 0.1 * scale, 0.07 * scale, c.q[1] + h.dy - 0.02 * scale));
      }
      at.needsUpdate = more.needsUpdate = cell.needsUpdate = h.shade.instanceMatrix.needsUpdate = true;
      h.mesh.geometry.instanceCount = h.shade.count = n;
      const u = h.mesh.material.uniforms;
      const q = h.town.uniforms[0];
      for (const key of LIKE) u[key].value = q[key].value;
      u.away.value = e;
      u.from.value.copy(q.from.value);
    }
    if (!done) return;
    W.herds.filter((h) => h.going && !h.there).forEach(letGo);
    W.herds = W.herds.filter((h) => !h.going || h.there);
  }
  /* a herd ripples, dims and leans with the trees round it */
  const LIKE = ['kick', 'amp', 'dim', 'lean'];
  /* trees going from, or coming back to, where a herd stands */
  function regrow(dt) {
    for (const t of W.towns) {
      if (!t.changing || !t.trees) continue;
      const { at, more } = t.trees.geometry.attributes;
      t.changing = false;
      t.wood.forEach((q, i) => {
        q.up = toward(q.up, q.goal, dt);
        if (q.up !== q.goal) t.changing = true;
        at.array[i * 4 + 1] = q.z0 * q.up;
        at.array[i * 4 + 3] = q.h * q.up;
        more.array[i * 3] = q.w * q.up;
      });
      at.needsUpdate = more.needsUpdate = true;
    }
  }

  const damp = (stiff, bounce) => 2 * Math.sqrt(stiff) * (1 - bounce / 100);
  const townDamp = damp(S.townStiff, S.townBounce);
  const landDamp = damp(S.townStiff, 0);
  const outDamp = damp(S.outStiff, S.outBounce);
  /* The forest's trees give way as a raised town is come nearer to, with the hand, and all of them while directions are given, which
     is eased as those begin and end */
  let easing = false;
  let guiding = 0;
  const nearer = (times) => Math.max(guiding, givenWay(times));
  /* pixels to a map unit with this town at rest, asked for in every frame and worked out once for each size of the screen */
  let restSeen = {};
  function restPpu(t) {
    const { w, h } = size();
    if (restSeen.t !== t || restSeen.w !== w || restSeen.h !== h) restSeen = { t, w, h, ppu: landing1(t) };
    return restSeen.ppu;
  }
  function makeRoom(dt) {
    if (!woodsWay) return;
    const want = told?.you && !dive.on ? 1 : 0;
    guiding = calm() ? want : toward(guiding, want, dt);
    easing = guiding !== want;
  }
  /* for the view as it is drawn */
  function giveWay() {
    if (!woodsWay) return;
    woodsWay.thin.value.setX(dive.on ? 0 : up ? nearer(ppuNow() / restPpu(up)) : guiding);
    /* what is not drawn at all with its trees gone follows at once: this frame may be the last for a while */
    close1.sift();
  }
  /* how much of a wood's tree at [x, z] is left, for what stands before "You" and what is tapped */
  const woodLeft = (x, z, wild = 1) => (woodsWay ? thinned(x, z, wild, woodsWay.thin.value.toArray()) : 1);

  /* how lively the liveliest thing on the land still is */
  let stir = 0;
  /* and the bushes, which are not counted in that, or street painting would wait for them: they are drawn as the rest is (REST) */
  let rustling = 0;
  /* a town's bridges are still to be made again for this size (rails.js): one a frame */
  let bridging = false;
  function lifting(dt) {
    const f = calm() ? 1 : 1 - Math.pow(0.012, dt);
    const much = up ? 1 : roomy();
    staging = false;
    /* up out of the ground quickly and down into it slowly. True once it has begun */
    const change = (a, goal) => {
      if (calm()) a.wait = 0;
      a.wait -= dt * 1000;
      if (a.wait > 0) return false;
      a.stand = calm() ? goal : clamp(a.stand + (goal ? dt / RISE : -dt / SINK), 0, 1);
      return true;
    };
    /* what stands on a town springs up as its land comes, with a hop, or goes down with it */
    const spring = (a, goal) => {
      if (a.stand === goal && a.out === goal) return;
      staging = true;
      if (!change(a, goal)) return;
      if (calm()) a.out = goal;
      else if (goal) {
        if (!a.rising) Object.assign(a, { rising: true, v: a.v + (a.kick ?? S.outKick), kick: S.outKick });
        for (let n = 0; n < 4; n++) {
          a.speed += (((1 - a.out) * S.outStiff - a.speed * outDamp) * dt) / 4;
          a.out = Math.max(0, a.out + (a.speed * dt) / 4);
        }
        if (Math.abs(1 - a.out) + Math.abs(a.speed) * 0.05 < 0.004) a.out = 1;
      } else {
        a.out += (Math.min(a.out, risen(a.stand)) - a.out) * (1 - Math.exp(-40 * dt));
        if (!a.stand) a.out = 0;
      }
      if (a.out === goal && a.stand === goal) Object.assign(a, { rising: false, speed: 0 });
    };
    if (growth) staging = !growth.still;
    else if (tale.waking) staging = true;
    else if (bridge.stand !== (up || !begun ? 0 : 1)) {
      staging = true;
      change(bridge, up || !begun ? 0 : 1);
    }
    W.towns.forEach((t, i) => {
      const a = anim[i];
      const mine = up === t;
      const was = groups[i].position.y;
      const age = growth ? growth.t - t.born : 0;
      if (growth) Object.assign(a, { stand: 1, out: STANDS.at(age), rising: age > 0 });
      else if (!awaited(t)) spring(a, !up || mine ? 1 : 0);
      /* into the app's map it goes with the move; coming back it springs up once the map is off it */
      const falls = dive.on && t.slug === dive.slug && !dive.back;
      const goal = mine ? ((dive.on && !dive.bare && dive.out === null) || a.wait > 0 ? 0 : S.lift) : (!up && !dive.on && hover === t.slug ? S.hoverLift : 0) * much - (press === t.slug ? S.press : 0) * Math.max(0.3, much);
      if (!falls) a.top = null;
      if (growth) {
        a.y = FLAT * (1 - LAND.at(age));
        a.v = -FLAT * LAND.speed(age);
      } else if (dive.routeGround?.slug === t.slug) {
        // Route camera and ground traverse the same plane, with no independent spring kick.
        a.y = dive.routeGround.high;
        a.v = 0;
      } else if (falls) {
        a.top ??= a.y / Math.max(dive.fall, 0.3);
        a.y = a.top * dive.fall;
        a.v = 0;
      } else if (calm()) a.y = goal;
      else if (dive.on && dive.out === null && !(mine && dive.back)) {
        a.v = 0;
        a.y += (goal - a.y) * (1 - Math.exp(-9 * dt));
      } else {
        /* back down it lands softly, level with its neighbours and never under them */
        const lands = !goal && a.y > 0;
        for (let n = 0; n < 4; n++) {
          a.v += (((goal - a.y) * S.townStiff - a.v * (lands ? landDamp : townDamp)) * dt) / 4;
          a.y += (a.v * dt) / 4;
        }
        if (lands && a.y < 0) a.y = a.v = 0;
      }
      if (!falls && dive.routeGround?.slug !== t.slug && Math.abs(a.v) + Math.abs(goal - a.y) < 0.004) {
        a.y = goal;
        a.v = 0;
      }
      const y = a.y - sunk(a.stand);
      if (y !== was) land.stale = true;
      if (!falls && !growth) stir = Math.max(stir, Math.abs(a.v), Math.abs(goal - a.y));
      a.dim += ((!up && !dive.on && hover && hover !== t.slug ? S.hoverDim * much : 0) - a.dim) * f;
      a.glow = lerp(a.glow, !up && !dive.on && (hover === t.slug || press === t.slug) ? 1 : 0, f);
      groups[i].position.y = y;
      if (t.trees) for (const u of t.uniforms) u.dim.value = Math.min(0.92, a.dim * 0.55);
      if (!t.mesh) return;
      const [turf, side] = t.mesh.material;
      /* the last of it fades into the country round it as it goes down */
      const faint = 1 - shows(a);
      const lit = a.glow * (1 - night.value * 0.55);
      turf.emissive.setRGB(0.13 * lit, 0.12 * lit, 0.03 * lit).lerp(kit.beyond.tone, faint);
      side.emissive.setRGB(0.1 * lit, 0.07 * lit, 0.03 * lit).lerp(kit.beyond.tone, faint);
      const c = (1 - a.dim * 0.24) * (1 - faint);
      turf.color.setScalar(c);
      side.color.setScalar(c);
    });
    /* a border is shut while the land on both its sides is level (scenery.js) */
    const heights = groups.map((o) => o.position.y);
    W.towns.forEach((t, i) => t.apart && heights.forEach((y, k) => (t.apart.value[k] = smooth(0.02, 0.6, Math.abs(y - heights[i])))));
    hush = visit && !up ? Math.max(hush, calm() ? 1 : Math.min(1, hush + dt / CHANGE)) : up && alone < 1 ? hush : up ? 0 : Math.max(0, hush - dt / CHANGE);
    alone = calm() ? (up ? 1 : 0) : clamp(alone + ((up ? 1 : -1) * dt) / CHANGE, 0, 1);
    staging ||= alone > 0 && alone < 1;
    /* the trains elsewhere are out of sight now */
    if (up && !staging) kit.fleet.keepTo(up);
  }
  /* ---------- the pubs and churches that only a raised town has (monuments.js) ---------- */
  /* Their pictures are asked for as soon as their town is the one gone to, so that they are on their way while it comes up. They are made
     once it stands by itself, and are given back once it does not: none of them is ever part of the whole forest, or costs it anything. The few
     drawn as 3D shapes do not wait for that: one whose pictures are there while the town is still coming up is made then, to hop with its landmarks */
  const unmade = (t) => W.locals.filter((m) => m.town === t && !m.mesh);
  const holdsLocals = (t) => !!t.marks?.some((m) => m.local);
  /* the picture that it cannot stand without: in the homepage's story a shape does without the painting */
  const faceOf = (m) => (tale.on && m.local && shapeSheet(m)) || m.pic;
  const ready = (m) => art.ready(m.pic) && art.ready(shapeSheet(m)) && art.settled('bushes');
  /* all of them, or those of them that are asked for */
  function furnish(t, locals = unmade(t)) {
    for (const m of locals) {
      seat(W, m);
      building(m, { art, sizes: SIZES, group: groups[t.i], night: cutNight, wind: t.trees.material.uniforms, inWater: W.inWater });
      m.rails = sides(W, m.p, m.stand);
      Object.assign(m, { order: t.marks.length, pop: 0, over: undefined, out: false });
      t.marks.push(m);
      t.uniforms.push(m.mesh.material.uniforms);
      if (shapeSheet(m)) {
        solid(m, { art, night: cutNight });
        art.load([shapeSheet(m)]).then(changed, changed);
      }
      /* one that does not come is left out, and keeps its pin */
      art.load([faceOf(m)]).then(() => {
        changed();
        cameUp(m);
        host.onMonuments?.();
      }, ignore);
    }
    if (locals.some((m) => m.bushes)) art.load(['bushes']).then(changed, changed);
    t.shod.value = t.marks.length;
    t.furnished = !unmade(t).length;
    relisted();
  }
  /* a building's or a platform's picture that nothing here shows any more: the homepage's story may keep it for a stop that it comes back to */
  const give = (id) => tale.gives(id) || art.drop(id);
  const using = (id) => every.some((m) => (m.local ? m.mesh && (m.pic === id || shapeSheet(m) === id) : m.solid && shapeSheet(m) === id)) || !!kit?.rails.uses(id);
  function unfurnish(t) {
    t.furnished = t.fetching = false;
    for (const m of t.marks.filter((o) => o.local)) {
      groups[t.i].remove(m.mesh);
      for (const o of [m.mesh, ...m.mesh.children]) {
        o.geometry.dispose();
        o.material.dispose();
      }
      t.uniforms.splice(t.uniforms.indexOf(m.mesh.material.uniforms), 1);
      t.stood?.value.fill(0);
      t.feet?.[m.order].set(0, 0, 0, 0);
      give(m.pic);
      if (shapeSheet(m)) give(shapeSheet(m));
      large = large.filter((id) => id !== m.pic);
      m.mesh = m.bushes = m.solid = null;
      m.since = 0;
    }
    t.marks = t.marks.filter((m) => !m.local);
    t.shod.value = t.marks.length;
    relisted();
  }
  /* every building there is now */
  function relisted() {
    every = [...W.marks, ...W.towns.flatMap((t) => t.marks?.filter((m) => m.local) || [])];
  }
  /* A main building with a 3D shape (shaped.js) stands as it while its town is raised, and is its painting again once that has gone down.
     A station's stands as its shape over the whole forest too, on the homepage once the picture for that is here: until then its painting stays up (`undressed`) */
  function dressing() {
    for (const m of W.marks) {
      const sheet = shapeSheet(m);
      if (!sheet || !m.mesh) continue;
      const raised = tale.on ? (standsOverForest(m) && art.ready(sheet)) || tale.holds(sheet) : mainShapeWanted(m, up, close(), visit?.m, dive.on);
      if (raised && !m.solid) {
        solid(m, { art, night: cutNight });
        art.soon([sheet]).then(changed, changed);
      } else if (!raised && m.solid && (tale.on || !standsOverForest(m)) && heightOf(m.town) < 0.02) {
        unshape(m);
        give(sheet);
      }
    }
  }
  function furnishing() {
    tale.near();
    dressing();
    /* and their stations' platforms (rails.js), which are part of the railway and not places */
    kit?.rails.raise((p) => (tale.on ? tale.holds(platform(p.id)) : !dive.on && p.town === up), (town) => heightOf(town) < 0.02, give);
    /* the homepage's story has some of them near its stops, once their pictures are here (story/near.js) */
    for (let come; tale.on && !growth && !up && (come = W.locals.find((m) => !m.mesh && m.town?.rooted && tale.holds(faceOf(m)))); ) {
      furnish(come.town, [come]);
      /* one a frame, so that none is long */
      if (!calm()) {
        changed();
        break;
      }
    }
    if (up && !up.furnished && !up.fetching && !dive.on && !tale.on) {
      up.fetching = true;
      /* one that does not come is asked for again when it is made */
      /* a 3D shape's pictures are not left until the move is over, so that it can come up with its town */
      for (const m of W.locals) if (m.town === up) for (const id of shapeSheet(m) ? [m.pic, shapeSheet(m), 'bushes'] : [m.pic]) art[shapeSheet(m) ? 'soon' : 'load']([id]).catch(ignore);
    }
    /* one a frame where its pubs stand is worked out, so that no frame is long */
    const next = up && !up.furnished && !dive.on && !tale.on && W.locals.find((m) => m.town === up && m.unsettled);
    if (next) seat(W, next);
    if (up && !up.furnished && up.rooted && !dive.on && !growth && !tale.on) {
      if (!staging) furnish(up);
      else {
        const early = unmade(up).filter((m) => shapeSheet(m) && !m.unsettled && ready(m));
        if (early.length) furnish(up, early);
      }
    }
    for (const t of W.towns) {
      /* gone from before it stood */
      if (t.fetching && !t.furnished && !holdsLocals(t) && t !== up) {
        t.fetching = false;
        for (const m of W.locals) if (m.town === t) for (const id of [m.pic, shapeSheet(m)]) if (id) art.drop(id);
      }
      if (!(t.furnished || holdsLocals(t)) || t === up || visit?.town === t || (dive.on && dive.slug === t.slug)) continue;
      if (t.marks.every((m) => !m.local || (m.pop <= 0.003 && !(tale.on && tale.holds(faceOf(m)))))) unfurnish(t);
    }
  }
  /* the size a monument keeps over the app's map */
  const kept = (m, k) => (MONUMENT[phone() ? 0 : 1] * Math.sqrt(m.H / 10.4)) / (m.H * k);
  /* Where a building has its foot, and which way that lies: near its real place or on it (`home`), and clear of the railway for how
     large it is (beside.js). Most of them face us, `yaw` being which way we look */
  for (const m of W.marks) m.rails = sides(W, m.p, m.stand);
  /* where a main building changes places, by how far the railways beside it push it, from whichever side it is seen. The same for as long as the map has its size */
  function turnsOf(m) {
    /* (a station is beside its line wherever it is) */
    if (!m.rails.near.length || m.k === 'station') return spots.TURNS;
    const key = `${far},${framed}`;
    if (m.turns?.key === key && m.turns.rails === m.rails) return m.turns.at;
    const push = (near) => {
      const px = near * far;
      const size = tale.on ? stature.landmark(px, far, framed, m.life, m.small) : stature.sized(m, px, far, framed);
      return pushed(m.rails.near, m.p, (m.W * m.scale * size) / 2, slimOf(px), stature.train(px, far, framed));
    };
    m.turns = { key, rails: m.rails, at: spots.turns(push) };
    return m.turns.at;
  }
  /* On which of its two places a building is to be (spots.js), and how it gets there: true while it does. It goes by how near all of it is seen from
     now, and not if the camera's way ends where it is on its place already. On a flight, which is short, they go at once, and so are there when it is.
     A raised town's are on their real places */
  const queue = { next: 0 };
  let nearWas = 0;
  function placing(m, dt, { near, leapt, falls, apart }) {
    if (dive.clear) return void spots.put(m, 1);
    /* one that goes into the ground, with its town or on the way into the app's map, stays where it is until it has gone */
    const goes = m.side !== undefined && (falls || (up && up !== m.town && m.pop > 0.003));
    const [now1, end] = m.local ? near.local : near.mark;
    const turns = m.local ? spots.LOCAL_TURNS : apart ? turnsOf(m) : spots.TURNS;
    const own = up === m.town && !m.local;
    const last = own ? 1 : spots.turn(m.side, end, turns);
    const side = goes ? m.side : own || flight || last === m.side || m.pop <= 0.003 ? last : spots.turn(m.side, now1, turns);
    if (!apart) return void Object.assign(m, { side, gone: side, hop: null });
    if (falls && m.hop) spots.put(m, m.side);
    const seen = side === m.side || [m.stand, m.p].some((q) => inSight(pr(q[0], markHeight(m), q[1])));
    if (spots.hop(m, side, { now, dt, still: calm() || !!growth || leapt || !seen, first: led?.m === m }, queue)) stir = Math.max(stir, 1);
  }
  /* is something that stands there, or its top, on the screen? */
  const inSight = ([x, y]) => x > -size().w * 0.15 && x < size().w * 1.15 && y > -size().h * 0.05 && y < size().h * 1.4;
  /* `dt`: one that is planned on the other side of a line goes over the rails in one hop when it is time, and never rests on them */
  function stood(m, home, size, pop, yaw, px, dt = 1e3) {
    const at = [lerp(m.stand[0], m.p[0], home), lerp(m.stand[1], m.p[1], home)];
    const own = m.along && m.rails.near.find((l) => l.n === m.along);
    const turn = own ? turned(own.heading, yaw) : 0;
    const foot = [Math.cos(yaw + turn), -Math.sin(yaw + turn)];
    const to = (all) => grown(all, at, foot, (m.W * size) / 2, pop, S.hoverOne * (m.lift || 1), slimOf(px), stature.train(px, far, framed));
    const over = m.rails.over(at) ? 1 : 0;
    m.over = calm() || m.over === undefined ? over : clamp(m.over + (over ? 1 : -1) * (dt / HOP), 0, 1);
    if (!m.over || m.over === 1) return { ...to(m.over ? m.rails.far : m.rails.near), turn, foot };
    const [a, b] = [to(m.rails.near), to(m.rails.far)];
    const mix = (k) => [0, 1].map((i) => lerp(a[k][i], b[k][i], smooth(0, 1, m.over)));
    return { q: mix('q'), rest: mix('rest'), turn, foot };
  }
  /* Is a building, its painting here, still waiting for its bushes and its shape, so that they do not come after it? Not for
     long: a request can hang, and they come up when they arrive */
  function undressed(m) {
    if ((!m.bushes || art.settled('bushes')) && (!m.solid || (!m.local && !standsOverForest(m)) || art.settled(shapeSheet(m)))) return false;
    if (!m.since) {
      m.since = performance.now();
      setTimeout(changed, DRESSING);
    }
    return performance.now() - m.since < DRESSING;
  }
  /* how big a building is to be */
  function wanted(m, small) {
    /* one that only its raised town has is nowhere else, but for the place that is gone to */
    if (m.local && up !== m.town && visit?.m !== m && dive.mark !== m && !(tale.on && tale.holds(faceOf(m)))) return 0;
    if (!art.ready(faceOf(m)) || undressed(m)) return 0;
    const mine = up === m.town;
    if (dive.out !== null) return anim[m.town.i].rising || anim[m.town.i].out === 1 ? (mine ? TOWN_POP : 1) : 0;
    if (dive.clear || (dive.on && !(dive.back && dive.bare))) {
      if (m.t !== dive.slug) return 0;
      return dive.mark === m ? small * 0.35 : 0;
    }
    if (mine) return dive.on || now - upAt > m.order * 70 ? TOWN_POP * (m === one ? (m.sizes || stature.SIZES).pointed : 1) : 1;
    if (up || !(anim[m.town.i].rising || anim[m.town.i].out === 1)) return 0;
    if (dive.on) return 1;
    if (m === one) return lerp(1.16, S.hoverOne, roomy());
    return hover === m.t && now - hoverAt > m.order * S.hoverGap ? lerp(1, S.hoverPop, roomy()) : 1;
  }
  /* one of them in the opening, with a few leaves off the trees it comes up through. One whose picture is late waits for that */
  function hop(m) {
    if (!art.ready(m.pic) || undressed(m)) m.born = Math.max(m.born, growth.t);
    const age = growth.t - m.born;
    if (age > 0 && !m.pop) kit.label.burst(m, now, OPENING.leaves, markHeight(m));
    const own = m.bounce === 1 ? MARK : spring(S.markStiff, lively(S.markBounce, m.bounce));
    m.pop = own.at(age);
    m.speed = own.speed(age);
  }
  const boxed = (all) => [Math.min, Math.max].flatMap((most) => [0, 1].map((k) => most(...all.map((v) => v[k]))));
  /* what the detail of a shape goes by on the homepage (`landmarkDetail`): with all of the forest in view as in the app from there, and at a stop, which is composed with it, all of it */
  const detailAt = (near) => Math.max(near * far, ENTIRE * smooth(1.5, 3, near));
  function growing(dt, k) {
    /* how many times nearer than all of the forest, or a raised town, it is seen from, and where the camera's way ends */
    const [all1, town1] = [ppu / far, ppu / Math.max(framed, ppuOf(rests))];
    const rest = view.dist / to.dist;
    const near = { mark: [all1, all1 * rest], local: [town1, town1 * rest] };
    const plannedGrain = host.farPictures ? grainOf() : 0;
    /* it has not come here from there, but simply is here */
    const leapt = !nearWas || Math.abs(Math.log(all1 / nearWas)) > 0.3;
    nearWas = all1;
    for (const m of every) {
      if (!m.mesh) continue;
      /* over the app's map there are only this town's, and those still going from the page before */
      const own = dive.on && m.t === dive.slug;
      const e = own || (dive.clear && present(m.town)) ? dive.settled : 0;
      if (dive.clear && !e) {
        show(m.mesh, false);
        continue;
      }
      const size1 = own ? kept(m, k) : 1;
      /* Close to in the app it is as large as the houses round it, but for the one that is open or pointed at. The homepage's stops are
         composed with them large */
      const usual = stature.landmark(ppu, far, framed, m.life, m.small);
      /* `full`, 0 to 1: how much it is drawn as in a raised town, full size at every zoom (stature.js `FULL`). It eases over */
      const raised = (tale.on ? m.local : up === m.town) && !dive.on ? 1 : 0;
      m.full = calm() || m.full === undefined || Math.abs(raised - m.full) < 0.005 ? raised : lerp(m.full, raised, 1 - Math.exp(-8 * dt));
      if (m.full !== raised) stir = Math.max(stir, 1);
      /* one whose turn to grow has not come is waited for, or the map comes to rest with it small */
      if (raised && up && now - upAt <= m.order * 70) stir = Math.max(stir, 1);
      const small = tale.on ? usual : stature.sized(m, ppu, far, framed);
      const large = usual * stature.fullSize(m, ppu, Math.max(framed, ppuOf(rests)));
      const normal = lerp(stature.overviewSize(m, small, ppu, far, framed), tale.on ? large : stature.measuredSize(m, large, ppu), m.full);
      m.lift = m === one || (visit && visit.m === m) ? lerp(usual / small, 1, m.full) : 1;
      /* A station is not shown while its exaggerated railway is over its
         place. A nearby landmark can explicitly opt into the same clearance
         threshold rather than move to a false site: its ordinary Nearby pin
         remains independent of this 3D artwork. */
      const waitsForRail = m.k === 'station' || m.clearFrom > 0;
      const veiled = waitsForRail && (m.local || (m.clearFrom > 0 && m.k !== 'station' && up === m.town)) && !(tale.on && tale.holds(faceOf(m))) && (!stature.stationNear(m.veiled === false, ppu, framed * (m.clearFrom || 0)) || (!m.exteriorSite && !inPoly(...m.p, m.town.poly)));
      if (veiled !== m.veiled) {
        const turns = veiled !== !!m.veiled;
        m.veiled = veiled;
        if (turns) {
          if (veiled) m.out = false;
          queueMicrotask(() => {
            restand();
            host.onMonuments?.();
          });
        }
      }
      const goal = tale.star(m, veiled ? 0 : wanted(m, size1), dt, ppu) * (dive.on ? 1 : m.lift);
      /* one of a town that has only now been built, behind another town, was never there: it does not spring down, which would
         keep the whole map moving for each town that is built */
      if (m.fresh && !goal) m.pop = 0;
      m.fresh = false;
      if (up !== m.town) m.out = false;
      else if (!m.out && goal > 1) {
        m.out = true;
        if (!calm() && !dive.on) {
          kit.label.burst(m, now);
          if (!m.hop) nudge(m, TOWN_KICK);
        }
      }
      /* over the app's map a zoom changes the size at once; only the pointer's own part of it springs */
      if (dive.clear && m.scaled) {
        m.pop *= m.scaled / k;
        m.speed *= m.scaled / k;
      }
      m.scaled = dive.clear ? k : 0;
      /* on the way into the app's map it goes with that, straight to the size it has there or into the ground, and does not bounce */
      const falls = own && !dive.clear && !dive.back && !calm();
      m.from = falls ? (m.from ?? m.pop) : null;
      const apart = spots.far(m, normal);
      placing(m, dt, { near, leapt, falls, apart });
      if (growth) hop(m);
      else if (falls) {
        m.pop = lerp(m.from, goal, goal ? dive.settled : dive.gone);
        m.speed = 0;
      } else if (calm()) {
        m.pop = goal;
        m.speed = 0;
      } else if (m.hop) {
        if (!spots.falling(m)) spots.rise(m, goal, dt);
      } else {
        const markDamp = damp(S.markStiff, lively(S.markBounce, m.bounce));
        for (let n = 0; n < 4; n++) {
          m.speed += (((goal - m.pop) * S.markStiff - m.speed * markDamp) * dt) / 4;
          m.pop += (m.speed * dt) / 4;
        }
      }
      if (!m.hop && Math.abs(m.speed) + Math.abs(goal - m.pop) < 0.002 * size1) {
        m.pop = goal;
        m.speed = 0;
      }
      /* over the app's map, where they are small, until it is within a pixel */
      const much = dive.clear ? (m.H * k) / 50 : m.H;
      stir = Math.max(stir, Math.abs(m.speed) * much * (dive.clear ? 0.2 : 1), Math.abs(goal - m.pop) * much);
      /* from near it is at its real size, or not far off that, in its real place */
      const give = m.bounce * clamp((m.speed * 0.045 * S.squash) / Math.max(size1, 0.02), -0.12 * S.squash, 0.16 * S.squash);
      const shapeReady = !!m.solid && (m.fountain || !dive.on) && art.ready(shapeSheet(m));
      m.size = stature.physicalSize(m, lerp(normal, 1, e) * m.scale, Math.max(m.pop, 0), give, shapeReady);
      /* A pub or church of a raised town makes way for the others with its town in view, and is on its real place from nearer. One whose two places
         are next to each other eases over */
      const home = apart ? m.side : m.local ? Math.max(e, smooth(1.25, 3, near.local[0])) : up ? 1 : Math.max(e, smooth(1.15, 1.9, near.mark[0]));
      if (!apart) m.way = home;
      /* over the app's map all of them face us on their real places */
      let { q, rest, turn, foot } = stood(m, home, m.size, Math.max(m.pop, 0), view.yaw, ppu, dt);
      /* on its raised town it is where scripts/settle-places-map.js put it, which is clear of the railway for how large it is there
         wherever there is room. A station's is beside its line there */
      if (m.full && !m.front && (!m.along || m.k === 'station')) [q, rest] = [q, rest].map((to) => [lerp(to[0], m.p[0], m.full), lerp(to[1], m.p[1], m.full)]);
      /* a pub with a 3D shape grows about its middle, which stays on its place */
      if (m.front || m.exteriorSite) [q, rest] = [[...m.p], [...m.p]];
      const over = apart && !m.side ? 0 : e;
      m.rest = [lerp(rest[0], m.p[0], over), lerp(rest[1], m.p[1], over)];
      m.q[0] = lerp(q[0], m.p[0], over);
      m.q[1] = lerp(q[1], m.p[1], over);
      /* its spot, which its plots go by (plots.js), before it is moved about the point that it grows from */
      const rested = [...m.rest];
      /* It grows and shrinks with the zoom about a point of its foot by its road, or a station by its line, which stays where it is
         (frontage.js `held`, scripts/settle-places-map.js). A building goes by its size at rest, so that one that is pointed at,
         or bounces, does so about its middle, and the pointer stays on it. A main building does so only as far as its town is
         raised, and in the homepage's story only a station does, as its stops are composed about the spots */
      const station = m.k === 'station';
      if (m.hold && (station ? m.solid : !tale.on && !m.fountain)) {
        const tall = (station ? Math.max(m.pop, 0) : TOWN_POP) * m.size * m.H * ((!m.flat && m.outline.shape?.size) || stature.SHAPE_SIZE);
        /* a homepage's waiting train and its tracks are drawn larger than the app's are from there: so far as the camera has come to one (with all of the forest in view it is where the app has it) */
        const off = tale.on ? wider(m.rails.near, m.p, m.hold, tale.rails(slimOf(ppu))).map((v) => v * tale.trained) : [0, 0];
        const grown = heldOff(m.hold, tall, ppu);
        const stepped = heldOff(m.hold, m.hold.at, ppu);
        const part = (1 - e) * (station || m.local ? 1 : m.full);
        for (let k = 0; k < 2; k++) {
          m.q[k] += (grown[k] + off[k]) * part;
          if (!station) m.rest[k] += grown[k] * part;
          /* the point that it grows about, as it is drawn: its middle less what it has grown and stepped back (for tests) */
          (m.anchor ||= [])[k] = m.q[k] - (m.hold.by[k] * tall + stepped[k]) * part;
        }
      }
      /* A street-anchored shape grows away from the road, just as a station grows away from its track.
         Use the same horizontal squash as shaped.pose so its front edge stays at the kerb through a spring.
         Keep the real pin unchanged; only its drawn centre and resting hit area move. */
      /* `roadward`, 0 to 1: its shape, which may come after the town has risen, goes over to the road and does not jump there */
      const shaped1 = m.roadAnchor && m.solid && art.ready(shapeSheet(m)) ? 1 : 0;
      if (m.roadAnchor) {
        m.roadward = calm() || m.roadward === undefined || Math.abs(shaped1 - m.roadward) < 0.005 ? shaped1 : lerp(m.roadward, shaped1, 1 - Math.exp(-6 * dt));
        if (m.roadward !== shaped1) stir = Math.max(stir, 1);
      }
      if (m.roadward && m.solid && (up === m.town || m.full) && !tale.on && !dive.on) {
        const unit = m.H * m.size * (m.solid.shape.size ?? stature.SHAPE_SIZE);
        const anchored = roadPosition(m, unit * Math.max(m.pop, 0) * (1 - give), ppu);
        const atRest = roadPosition(m, unit * TOWN_POP, ppu);
        /* it goes over to its road as the town rises, as far as it has grown */
        const planted = m.full * m.roadward;
        if (anchored && atRest) for (let k = 0; k < 2; k++) {
          m.q[k] = lerp(m.q[k], anchored[k], planted);
          m.rest[k] = lerp(m.rest[k], atRest[k], planted);
        }
      }
      m.turn = turn * (1 - e);
      m.foot = foot;
      m.mesh.geometry.attributes.at.setXYZW(0, m.q[0], -m.H * m.size * 0.012 * (1 - e), m.q[1], m.H);
      m.mesh.geometry.attributes.at.needsUpdate = true;
      /* out of the view it is not drawn. How large it is only shows on the graphics card, so three.js is told */
      const skyline = stature.towerHeight(m, tale.on ? Infinity : ppu);
      drawnWithin(m.mesh, m.q[0], (m.H * skyline * m.size * m.pop) / 2, m.q[1], (m.H * skyline * 1.4 + m.W * 0.7) * m.size * Math.max(0, m.pop) + 0.5);
      /* over the app's map they are placed by its camera */
      if (dive.on) m.mesh.frustumCulled = false;
      if (m.bushes) {
        /* about its foot, so in the same ball */
        m.bushes.geometry.boundingSphere = m.mesh.geometry.boundingSphere;
        m.bushes.frustumCulled = m.mesh.frustumCulled;
        if (m.exteriorSite) m.bushes.position.y = markHeight(m) - heightOf(m.town);
        /* without their picture, which is not asked for again, it stands bare */
        m.bushes.visible = art.ready('bushes');
      }
      m.mesh.position.y = (m.shown ? 0 : Math.max(0, m.pop - 1) * 1.1 * m.size * (1 - e)) + markHeight(m) - heightOf(m.town);
      const u = m.mesh.material.uniforms;
      u.pop.value = Math.max(0, m.pop) * m.size;
      u.heading.value.set(Math.cos(m.turn), Math.sin(m.turn));
      if (turn) m.town.lies?.[m.order].set(...foot);
      u.give.value = give;
      u.lean.value = lean();
      u.away.value = e;
      /* their bouncing is drawn, but nothing that waits for the map to come to rest waits for them */
      if (m.bushes) rustling = Math.max(rustling, rustle(m, dt, calm() || !m.bounce));
      show(m.mesh, m.pop > 0.003);
      /* its shape in place of the painting, where there is one and its sheet has come */
      // Some mapped station entrances are at road-bridge level (OSM layer 1).
      // Stand on the existing bridge deck wherever the engine has one; the
      // true station entrance is not pulled across or laid in the railway.
      const deck = STATION_SITES[m.id]?.grade === 'over-track' && !dive.on ? Math.max(0, kit.rails.bus(...m.q) || 0) : 0;
      const shaped = !!m.solid && pose(m, shapeReady, tale.on ? detailAt(ppu / far) : ppu, m.full * (m.roadward || 0), deck);
      if (!shaped && plannedGrain && SIZES[`far/${m.pic}`] && art.distant(m.pic) && m.pop > 0.003) {
        const height = m.H * m.size * Math.max(m.pop, 1) * plannedGrain;
        const normalLimit = SIZES[m.pic][1] * 1.1;
        const { w, h } = size();
        const at = pr(m.q[0], markHeight(m) + m.H * m.size / 2, m.q[1]);
        const reach = height / size().dpr;
        if (height > SIZES[`far/${m.pic}`][1] * 0.65 && at[0] > -reach && at[0] < w + reach && at[1] > -reach && at[1] < h + reach) {
          // If a very large close picture is already needed, leave that to the existing
          // enlarge pass instead of paying for both larger sizes.
          if (height < normalLimit) art.normal(m.pic).then((yes) => yes && changed()).catch(ignore);
        }
      }
      /* about its painting, where they have not been put yet (its shape puts them about itself) */
      if (m.bushes && !shaped) {
        const y = -m.H * m.size * 0.012 * (1 - e);
        const put = `${m.q},${y}`;
        if (m.bushes.userData.put !== put) {
          const { at } = m.bushes.geometry.attributes;
          for (let i = 0; i < at.count; i++) at.setXYZ(i, m.q[0], y, m.q[1]);
          at.needsUpdate = true;
          m.bushes.userData.put = put;
        }
      }
      /* the houses and trees that it covers, as large as it is drawn, make way */
      if (m.local) {
        /* at one end of its way, and over the rails if it is going: where it is drawn is its spot */
        const at = (home === 0 || home === 1) && (!m.over || m.over === 1) ? rested : null;
        close1.stands(m, home, at, m.pop > 0.003 && !dive.clear ? m.size * m.pop : 0);
      }
      const under = shaped ? shadow(m) : null;
      if (under) m.town.lies?.[m.order].set(...under.along);
      else if (m.solid) m.town.lies?.[m.order].set(...foot);
      m.town.feet?.[m.order].set(m.q[0], m.q[1], under?.wide ?? m.W * 0.95 * m.size * Math.max(m.pop, 0.01), Math.min(1, m.pop) * (1 - e) * SHADE);
    }
  }

  /* how much of its size a tree keeps there */
  const keep = (k) => clamp(4.1 * 0.42 * k, TREE[phone() ? 0 : 1], TREE[2]) / (4.1 * k);
  /* What the live woods go by: how far off all of the forest is seen from. While a town is up it stays what it was, or the panel that comes with
     the town, which leaves less room for the forest, would make its trees shrink before it has sprung up */
  let held = 0;
  /* what stands on the land, with the app's map under it or not */
  function settle(dt, k, living) {
    held = !held || calm() ? far : up ? held : lerp(held, far, 1 - Math.exp(-6 * dt));
    const { on, slug, clear } = dive;
    const there = on ? 1 - dive.gone : 1;
    /* on the way into the app's map the houses go down to their roofs, and those lie on the ground until it has turned into the map */
    const falling = on && !clear && !dive.back;
    for (const t of W.towns) {
      const own = on && t.slug === slug;
      t.here = on ? (own && !clear ? 1 : toward(t.here || 0, own ? 1 : 0, dt)) : 0;
      if (t.here > 0 && t.here < 1) stir = 1;
      const near = present(t);
      const stand = clear ? 0 : things3d(t);
      const { stand: a, rising } = anim[t.i];
      /* in the opening each tree springs up by itself (cutouts.js) */
      const grown = growth ? (rising ? 1 : 0) : stand;
      show(groups[t.i], near > 0 || (!clear && a > 0));
      if (!t.rooted || (clear && !near)) continue;
      const [u] = t.uniforms;
      u.kick.value += dt;
      u.sway.value = calm() ? 0 : S.sway;
      u.away.value = near ? dive.settled : 0;
      u.lean.value = lean();
      /* the rest of its houses and trees come up between the first as it is come near to, and the clumps round its landmarks go */
      const own1 = !t.fine || clear ? 0 : up === t ? Math.max(alone, stature.fineness(ppu, far)) : stature.fineness(ppu, far);
      if (!t.fine || !t.own?.full) t.arrive = 0;
      else if (calm() || !fade) t.arrive = 1;
      else t.arrive = Math.min(1, t.arrive + dt / COME);
      t.near = own1 * t.arrive;
      const coarse = 1 - t.near * (1 - (near ? dive.settled : 0));
      /* the live woods keep their size through the jump of a town that is opened, and draw in to that of its own trees as it settles */
      const there1 = t.near * (falling ? 1 : Math.min(1, stand));
      t.huge = calm() || !fade || t.huge === undefined ? 1 - there1 : clamp(1 - there1, t.huge - dt / LINGER, t.huge + dt / LINGER);
      if (Math.abs(t.huge - 1 + there1) > 0.001) stir = 1;
      close1.show(t, { there: there1, huge: t.huge, ppu, dpr: size().dpr, lean: lean(), tall: Math.max(0.001, grown), roofs: falling ? ROOFS : 0, breeze: !calm(), clump: 1 - (near ? dive.settled : 0), slim: slimOf(ppu), yards: stature.mapped(ppu, far, framed) < 0.8 ? Math.min(1, slimOf(ppu) / SHOWN) : 0, like: like(), giant: stature.giants(ppu, held) });
      if (t.slug === 'loughton') {
        const inView = !tale.on && !clear && ppu >= 150 && there1 > 0.9 && Boolean(sees(PADDOCK_CENTRE[0], heightOf(t), PADDOCK_CENTRE[1], -0.1));
        const visible = paddockVisible(ppu, there1, dive.on, inView);
        if (visible && !paddock) {
          paddock = makePaddock();
          groups[t.i].add(paddock);
          land.stale = true;
        }
        if (paddock) show(paddock, visible);
        const closeCab = ppu >= 95 && there1 > 0.9 && !dive.on && !tale.on && !plain && !clear;
        if (closeCab) {
          if (!calm() && !halted && document.visibilityState === 'visible') cabTime += living;
          cabState = cabPose(cabTime);
          const seen = Boolean(sees(cabState.at[0], heightOf(t), cabState.at[1], -0.12));
          if (cabVisible(ppu, there1, dive.on, seen) && !localCab) {
            localCab = makeLocalCab();
            groups[t.i].add(localCab.group);
          }
          if (localCab) {
            show(localCab.group, seen);
            if (seen) localCab.pose(cabState);
          }
        } else if (localCab) show(localCab.group, false);
      }
      if (t.grazed) t.grazed.near.value = t.near;
      u.grow.value = (near || grown) * coarse * lerp(stature.crowns(ppu, far), 1, near ? dive.settled : 0);
      u.keep.value = keep(k);
      if (clear) for (const q of t.uniforms) q.dim.value = 0;
      show(t.trees, (near > 0 || grown > 0.01) && coarse > 0.01);
      /* a town page is drawn while the land is still being made behind it */
      if (!t.laid) continue;
      show(t.mesh, !clear && a > 0);
    }
    if (!kit) return;
    /* a seam is there as much as the land on both its sides is */
    const [heights, shownOf] = [W.towns.map(heightOf), W.towns.map((t) => (groups[t.i].visible && t.mesh?.visible ? shows(anim[t.i]) : 0))];
    kit.between.lie(heights, shownOf, lip.value.y);
    kit.bounds?.lie(heights, shownOf);
    kit.rails.show(!clear && (there > 0.01 || dive.out !== null));
    kit.beyond.show(!clear);
  }

  /* ---------- tilting the phone (js/places-map-sway.js) ---------- */
  /* `tilts(dt, how)` says by how many degrees the picture is turned round the land in the middle, and how far the phone is lifted: 0
     lying flat, when the map is looked nearly straight down on, to 1, when it is seen as usual (null: no sensor, as usual). Neither is
     part of the view: the camera alone has them, so pins, names and taps go by it, and nothing has been moved. While there are
     directions the lean is theirs (`lead`) */
  let tilts = null;
  let tilted = [0, 0];
  let tilting = false;
  /* how far it lies flat (1 - lifted), how much of that is let at the camera just now, and both */
  let prone = 0;
  let leant = 0;
  let lie = 0;
  function tilt(dt) {
    if (!tilts) return;
    const moving = !shown || fade !== 1 || dive.on || !!growth || !!opening || calm();
    const off = moving || !!flight || staging || !!after || !!visit || bound() || size().plain;
    const [turn, lifted, busy] = tilts(dt, grip.size || grip.busy ? 'hold' : off ? 'off' : 'on');
    if (lifted !== null) prone = 1 - lifted;
    const want = lifted === null || moving || told ? 0 : 1;
    leant = calm() ? want : lerp(leant, want, 1 - Math.exp(-8 * dt));
    if (Math.abs(leant - want) < 0.004) leant = want;
    lie = leant * prone;
    tilted = [turn, lie];
    tilting = busy || leant !== want;
    easeSteep(dt);
  }
  /* From straight down the land is not foreshortened: how much further off it takes to have all of the forest, or the raised town, in
     the clear part, and where its middle then is. Worked out once for a size, and eased from one to the other */
  let steepFit = null;
  const steepNow = { grow: 1, x: 0, z: 0 };
  function easeSteep(dt) {
    if (!lie) return;
    const a = area();
    const key = `${up?.slug},${size().w},${size().h},${a.x},${a.y},${a.w},${a.h}`;
    const first = !steepFit;
    if (steepFit?.key !== key) {
      const high = up ? S.lift : 0;
      const [from, to1] = [under0(whole(up), high), under0(whole(up, HIGH), high)];
      steepFit = { key, grow: Math.max(1, to1.far / from.far), x: to1.x - from.x, z: to1.z - from.z };
    }
    for (const k of ['grow', 'x', 'z']) steepNow[k] = first || calm() ? steepFit[k] : lerp(steepNow[k], steepFit[k], 1 - Math.exp(-6 * dt));
    if (Math.abs(steepNow.grow - steepFit.grow) + Math.abs(steepNow.x - steepFit.x) + Math.abs(steepNow.z - steepFit.z) > 0.01) tilting = true;
    else Object.assign(steepNow, { grow: steepFit.grow, x: steepFit.x, z: steepFit.z });
  }
  /* view `v` as the camera has it with the phone held as it is: leaned towards straight down, by as much as a hand's own lean leaves */
  function leaned(v) {
    if (!lie) return v;
    const t = pinned();
    const high = t ? heightOf(t) : 0;
    const pitch = Math.max(v.pitch, Math.min(HIGH, v.pitch + lie * (HIGH - leans(v.dist, 0))));
    let { x, z, far } = under0(v, high);
    /* only as far as it is drawn back to all of it: from close to, what is in the middle stays there */
    const k = visit ? 0 : lie * (1 - nearness(v.dist));
    far *= steepNow.grow ** k;
    x += steepNow.x * k;
    z += steepNow.z * k;
    return { ...over0({ x, z, far }, v.yaw, pitch, high), free: v.free };
  }
  /* what the camera has: that, turned a little to the side */
  let camView = view;
  function swayedView() {
    camView = leaned(view);
    const [turn] = tilted;
    if (!turn) return camView;
    const t = pinned();
    const high = t ? heightOf(t) : 0;
    camView = { ...over0(under0(camView, high), camView.yaw + (turn * Math.PI) / 180, camView.pitch, high), free: camView.free };
    return camView;
  }

  /* ---------- one frame ---------- */
  let nightWas = -1;
  function lighting(dt) {
    const want = host.dark() ? 1 : 0;
    night.value = calm() || dt === 0 ? want : lerp(night.value, want, 1 - Math.exp(-6 * dt));
    if (Math.abs(night.value - want) < 0.004) night.value = want;
    /* pictures over the app's dark map are only a little dimmed, so they still read */
    cutNight.value = night.value * (dive.on ? 1 - 0.8 * dive.settled : 1);
    if (night.value === nightWas) return;
    nightWas = night.value;
    if (!kit) return;
    kit.lamp.set(night.value);
    kit.beyond.light(night.value);
    kit.fleet.light();
    kit.buses.light();
  }
  /* where the camera was in the last frame, and whether it had moved by then */
  let eye = '';
  let gliding = false;
  /* the streets of the town in the middle are asked for no more often than this */
  const seeks = atMost(100);
  const eyeNow = () => `${view.x},${view.z},${view.dist},${view.yaw},${view.pitch},${view.free},${off.x},${off.y}`;
  /* how far it still has to go, in map units */
  let left = 0;
  function follow(dt) {
    const f = calm() ? 1 : 1 - Math.exp(-(host.follow?.() ?? S.follow) * dt);
    left = Math.abs(to.dist - view.dist);
    for (const k of PARTS) left = Math.max(left, Math.abs(to[k] - view[k]) * (k === 'yaw' || k === 'pitch' ? 60 : 1));
    if (left < 0.02) Object.assign(view, to);
    else {
      for (const k of PARTS) view[k] += (to[k] - view[k]) * f;
      view.dist *= Math.pow(to.dist / view.dist, f);
    }
  }
  /* From far off a building stands in a clearing near its real place, and from near on it (spots.js). One that is come nearer to
     is under the pointer, or between the fingers, there as well: the map goes along with it, to the end of its way also when it has been let go of */
  let led;
  let giant = 1;
  /* the building whose middle line is nearest, no more than a finger's width away; of two that overlap, the one whose foot is */
  function beside(x, y) {
    let [best, near] = [null, phone() ? 30 : 22];
    for (const m of every) {
      if (!m.mesh?.visible) continue;
      const [a, b] = [pr(m.q[0], markHeight(m), m.q[1]), crown(m.q, markHeight(m), m.H * m.size)];
      const d = Math.hypot(x - a[0], y - clamp(y, b[1], a[1])) + Math.hypot(x - a[0], y - a[1]) * 0.3;
      if (d < near) [best, near] = [m, d];
    }
    return best;
  }
  function along(end) {
    if (led === undefined) {
      const m = beside(...grip.at);
      const foot = m && pr(m.q[0], markHeight(m), m.q[1]);
      const [a, b] = m ? [floor(...foot, leaned(view), [0, 0]), floor(...grip.at, leaned(view), [0, 0])] : [];
      /* how far its foot is from the pointer, on the ground, for how large it is */
      led = m && { m, way: m.way, x: (a[0] - b[0]) / giant, z: (a[1] - b[1]) / giant };
    }
    if (!led) return;
    const { m, x, z } = led;
    const [more, less] = [m.way - led.way, giant - stature.landmark(ppuNow(), far, framed)];
    led.way = m.way;
    if (!more && !less) return;
    const by = [0, 1].map((i) => (m.p[i] - m.stand[i]) * more + [x, z][i] * less);
    grip.carry(...by);
    if (!end) return;
    end.x += by[0];
    end.z += by[1];
  }
  /* a panel that opens or closes takes the picture along with it */
  function centre(dt) {
    const m = middle();
    /* and is not behind a camera that is quicker, as on the way out of the homepage */
    const f = calm() || !view.free ? 1 : 1 - Math.exp(-Math.max(S.follow, host.follow?.() ?? 0) * dt);
    for (const k of ['x', 'y']) off[k] = Math.abs(m[k] - off[k]) < 0.1 ? m[k] : lerp(off[k], m[k], f);
  }
  /* `real`: how far the camera and what springs go on. `lapse`: how long it is since the last frame, which the trains and buses go by */
  function step(real, lapse = real) {
    const dt = real * S.speed;
    now += dt * 1000;
    halted = !!host.stopped?.();
    life = clamp(life + (asleep() ? -real : real) / DOZE, 0, 1);
    const living = halted ? 0 : dt * smooth(0, 1, life);
    wind += living;
    beat += living * 1000;
    stir = rustling = 0;
    if (after && !dive.on) onward();
    if (growth) grow(real);
    lead(real);
    tilt(real);
    // Do not spend any of the route flight before the camera-matched handoff has
    // actually been presented. On a busy device the first tick can be 120ms.
    if (flight && !flight.firstFrame) flying(dt);
    if (!visit?.held) Object.assign(was, view);
    if (flight || dive.on || opening) grip.wait();
    else if (grip.step(real)) {
      anchored = true;
      steep = clamp(view.pitch, HIGH, steep);
      along();
      Object.assign(to, view);
      taken();
    } else if (told && !visit.free) escorted();
    else {
      follow(dt);
      if (led) along(to);
    }
    giant = stature.landmark(ppuNow(), far, framed);
    dive.step(dt);
    centre(dt);
    fade = calm() ? shown : clamp(fade + (Math.sign(shown - fade) * real) / (growth ? OPENING.fade : FADE), 0, 1);
    if (Math.abs(fade - shown) < 0.001) fade = shown;
    if (!fade && !shown) {
      /* or the next time it is shown would begin with a flash of this one's last frame */
      opacity(canvas, 0);
      opacity(over, 0);
      dive.stop();
      handoffLens = null;
      cam.fov = standardFov;
      cam.updateProjectionMatrix();
      finish(true);
      masked = false;
      /* the next that it shows is not this walk */
      guiding = 0;
      woodsWay?.thin.value.setX(0);
      return false;
    }
    opacity(canvas, fade);
    const k = dive.on ? dive.k : 1;
    const whole = !dive.clear;
    if (whole) lifting(dt);
    sizing(dt);
    settle(dt, k, living);
    growing(dt, k);
    unblock(dt);
    if (!grip.busy && (flight || dive.on || !led || (!led.m.hop && led.way === led.m.way))) led = undefined;
    furnishing();
    regrow(dt);
    for (const u of windy) u.value = calm() ? 0 : wind;
    if (whole) {
      running(dt, living, lapse);
    } else opacity(over, 0);
    graze(dt, living, k);
    const seenFrom = swayedView();
    // Keep the actual selected ground point on an eased screen path. Ground-plane
    // centre/distance alone cannot do this because pitch and panel view-offset
    // change its projection, especially when the destination is off-centre.
    const route = dive.routeAnchor || (flight?.routeAnchor && {
      ...flight.routeAnchor, goal: to, goalHigh: high0(), progress: ease(Math.min(1, flight.t / flight.secs)), lens: flight.lensTo,
    });
    if (route) {
      const end = routePoint(route.goal, route.goalHigh, route.point, focal(route.lens), routeOffset(route.goal, middle(), route.lens), size());
      const town = pinned() || up;
      const high = town ? heightOf(town) : 0;
      if (end) {
        const pixel = route.from.map((x, i) => lerp(x, end[i], route.progress));
        const fixed = routeAnchorPose(seenFrom, high, route.point, pixel, focal(handoffLens), routeOffset(seenFrom, off, handoffLens), size());
        // Remember the actual camera too, in case a second interaction cancels
        // the flight before it reaches its usual endpoint.
        view.x += fixed.x - seenFrom.x;
        view.z += fixed.z - seenFrom.z;
        camView = fixed;
      }
    }
    aim(cam, camView, off, handoffLens);
    makeRoom(real);
    if (whole && tale.step(dt, veil * (dive.on ? 1 - dive.gone : 1) * (up ? 1 - alone : 1), view.dist, halted)) stir = Math.max(stir, 0.03);
    const { share } = land.sharp;
    const finer = (q, over = SHARPEN) => {
      if (q.value < 1) q.value = whole && !calm() ? Math.min(1, q.value + real / over) : 1;
    };
    if (land.full) finer(share);
    /* the ground of a town whose streets are known comes and goes with them; another's stays while it stands by itself */
    for (const t of W.towns) {
      if (!t.own?.full) continue;
      if (t.fine) t.own.share.value = smooth(0, 0.6, t.near);
      else if (up === t) finer(t.own.share);
    }
    /* it has no houses on it, so it is only there with the live towns */
    if (near.at) {
      finer(near.come, COMING);
      near.share.value = near.come.value * (up ? 1 : smooth(1.4, 2.1, ppuNow() / far));
      if (fore.at) finer(fore.come, COMING);
      fore.share.value = fore.come.value;
    }
    for (const t of W.towns) if (t.close) t.close.value = t.fine ? near.share.value : 0;
    thinning();
    gliding = eyeNow() !== eye;
    const still = !gliding && stir < 0.02 && rustling < 0.02;
    eye = eyeNow();
    /* any move lifts the hold on what broke, also one that ends where it began */
    if (eye !== brokeAt) brokeAt = null;
    rested = still ? rested + real * 1000 : 0;
    lighting(dt);
    /* no thicker from close to than it is over the whole of it */
    scene.fog.near = seenFrom.dist + Math.max(view.dist, room) * 0.12;
    scene.fog.far = seenFrom.dist + Math.max(view.dist, room) * 0.75;
    stray();
    nearTown();
    if ((grip.busy || gliding) && seeks(now)) {
      for (const t of nearby().slice(0, 1)) close1.load(t).catch(ignore);
    }
    if (listed && listed !== hover && !up && !visit && !opening && !grip.busy && live() && settledIn()) point(townBy(listed));
    if (hover && dwelt !== hover && !up && live()) hasten(townBy((dwelt = hover)));
    /* the page's own moves are long in settling, so what they come to is made finer over the last of them */
    attend(moving() && !(tale.on && !growth && left < 0.5));
    const holding = moved();
    if (holding) {
      [view.x, view.z].forEach((v, k) => {
        if (Math.abs(v - last[k]) > 0.002) travel[k] = Math.sign(v - last[k]);
        else if (Math.abs([view.x, view.z][1 - k] - last[1 - k]) > 0.002) travel[k] = 0;
      });
    } else if (wasHeld) releasedAt = performance.now();
    [last[0], last[1]] = [view.x, view.z];
    if (grip.busy) paintAhead();
    if (holding && !size().plain && near.at && !tale.on && looking()) closer(true).catch(ignore);
    if (holding || wasHeld) soon();
    wasHeld = holding;
    if (whole) {
      const px = size().h / (2 * view.dist * Math.tan((cam.fov * Math.PI) / 360));
      walking();
      const here = youOn ? stands(youOn) : 1 - alone;
      kit.you.step(dt, beat, { px, raised: Math.max(alone, smooth(1.15, 1.9, ppuNow() / far)), shown: here * (dive.on ? 1 - dive.gone : 1), still, town: youOn, built: every });
    }
    render(whole);
    // The fade is already underway; this is only the first visible camera frame,
    // not a timer or an additional pause. Hidden ticks cannot consume it.
    if (shown && fade > 0 && flight?.firstFrame) flight.firstFrame = false;
    if (host.onMoved) {
      const t = pinned();
      const where = `${eye},${size().w},${size().h},${t ? heightOf(t) : 0},${tilted}`;
      if (where !== movedAt || (dive.on && whole) || kit?.you.lively) host.onMoved();
      movedAt = where;
    }
    if (whole) kit.label.draw(now, { dpr: size().sharp, labels: dive.on || visit?.m?.exteriorSite || tale.alone || (owns && !up) ? 0 : veil * smooth(0, 1, 1 - alone) * (1 - hush), moving: gliding || stir > 0.3 || grip.busy, framed: !strayed && !flight && !opening && !tale.waking, loose: !!up || !!opening || tale.waking || (!!flight && !flight.home), far: dive.on || up ? 0 : smooth(0, 1, 1 - alone) * (1 - hush), grown: growth && !calm() ? growth.t : null, tilted: tilted[0] || tilted[1] ? `${tilted}` : '' });
    if (finished && shown && !flight && !staging && !dive.on && !growth && !after) arrived();
    nextTowns();
    return true;
  }
  /* the forest is, or is about to be, what is showing: its ground is painted sharp as soon as nothing is moving */
  function refine() {
    land.wanted = true;
    /* the rest of it comes first */
    if (!all) return;
    sharpen().catch(ignore);
  }
  /* something is on its way from one place to another: drawn as often as the display allows */
  const bound = () => !dive.on && !opening && (to.dist !== view.dist || PARTS.some((k) => to[k] !== view[k]));
  const moving = () =>
    fade !== shown ||
    (!!growth && !growth.still) ||
    !!after ||
    !!flight ||
    staging ||
    stir > 0.02 ||
    (!dive.clear && (dive.on || grip.busy || gliding || eyeNow() !== eye || bound()));
  /* The panel is over all of it but, at its tallest, a strip along the top. A phone's sheet comes further up (`foot`) than the
     clear part the land is framed in goes down */
  const covered = () => {
    const { w, h } = size();
    const i = host.insets() || {};
    return w - (i.left || 0) - (i.right || 0) < STRIP || h - (i.top || 0) - Math.max(i.bottom || 0, host.foot?.() || 0) < STRIP;
  };
  /* With no movement wanted and directions open it rests as well, until the app says something else of the way. It says so itself (`fresh`), and is
     asked now and then for what it does not know of, such as a compass that has gone quiet */
  const turnedAway = () => !!visit && shown === 1 && !dive.on && (told && asleep() ? worthDrawing(noted, host.guide?.() || null, xy) : otherWay(told, host.guide?.() || null));
  let asking = 0;
  /* At rest nothing is drawn, so what the app would be asked in a frame is asked here: where "You" is by now, which way the phone
     faces, the way there, and the theme */
  const news = () => {
    if (kit) walking();
    return !!kit?.you.due || !!kit?.you.stale || turnedAway() || night.value !== (host.dark() ? 1 : 0) || W.herds.some((h) => h.there !== (h.going ? 0 : 1));
  };
  function attendWay() {
    clearTimeout(asking);
    asking = setTimeout(() => {
      if (news()) changed();
      else if (shown && (!life || (told && calm()))) attendWay();
    }, 250);
  }
  /* ms until the next frame is wanted: null when nothing would change, or none of it can be seen */
  function gap() {
    /* another follows one that is not whole, at once */
    if (masked) return 0;
    /* with directions open no more than half the display's frames are drawn, unless the reader's own hand is on the map; and once the
       walker and the phone are still, none for what only moves for its own sake */
    const guided = !!told && !dive.on;
    const dozing = guided && !grip.busy && !life && asleep();
    const pace = guided && !grip.busy ? REST : 0;
    if (moving() || (!dive.clear && !dozing && (london.lively(now) || (kit?.you.lively && !calm())))) return pace;
    if (covered()) return null;
    if (tilting && !dozing) return pace;
    const settling =
      bridging ||
      easing ||
      W.towns.some((t) => t.changing) ||
      W.herds.some((h) => h.there !== (h.going ? 0 : 1)) ||
      (!dive.clear && ((!!land.full && land.sharp.share.value < 1) || W.towns.some((t) => (t.fine && t.own.full && t.arrive < 1) || (t === up && t.own?.full && t.own.share.value < 1)) || [near, fore].some((o) => o.at && o.come.value < 1)));
    /* with no movement wanted, or with the scenery asleep, only until everything is in its place */
    if (calm() || (!life && asleep())) {
      if (settling || !rested || (!dive.clear && kit.label.lively) || turnedAway() || night.value !== (host.dark() ? 1 : 0)) return REST;
      if (told || !life) attendWay();
      /* the real buses go on while the rest sleeps, drawn now and then: while one in view moves, and not for ever */
      return !told && !calm() && !host.stopped?.() && document.visibilityState === 'visible' && performance.now() - lastSeen < DRIVING && kit?.buses.moved ? DRIVEN : null;
    }
    /* stopped, no longer than what was on its way takes to get there */
    if (host.stopped?.() && !settling && rested > SETTLED) return null;
    return REST;
  }
  let seenAt = '';
  let paintedAt = '';
  let movedAt = '';
  const render = (whole) => {
    seenAt = dive.clear ? `${view.x},${view.z},${view.dist},${view.yaw}` : '';
    /* In every second frame while the towns come and go. On a slow phone once they have, and then only when everything has come to rest */
    const over = land.staged && !staging;
    land.staged = staging;
    if (whole && (over || (land.stale && !(size().plain && land.shaded && moving()) && !(land.late && staging)))) {
      R.shadowMap.needsUpdate = land.shaded = land.late = true;
      land.stale = false;
    } else land.late = false;
    shadows = footing(W.towns, groups, cam);
    const under = whole && shown === 1 && fade === 1 && !dive.on && !opening && (grip.busy || gliding || !!flight);
    masked = blind.cover((under && host.hides?.()) || null, size().w, size().h);
    giveWay();
    R.render(scene, cam);
    blind.done();
  };

  /* ---------- finding what is under a point ---------- */
  const ray = new T.Raycaster();
  const spot = new T.Vector2();
  function shoot(x, y) {
    const { w, h } = size();
    ray.setFromCamera(spot.set((x / w) * 2 - 1, 1 - (y / h) * 2), cam);
  }
  const onLand = (t, x, y) => {
    shoot(x, y);
    return ray.intersectObject(t.mesh)[0]?.point || null;
  };
  /* is a point of the screen on a building's picture, `w` wide and `h` tall over its foot at `a`? The foot of one that is turned is not
     level, and its picture is that much narrower */
  const onto = (m, x, y, a, w, h, finger = 0) => {
    /* a 3D shape is where it is drawn: inside the outline of its box, not the square round that, whose empty corners would take
       a tap from a real cow or the pub beside it. A small one also has the room a finger is given at its foot */
    if (m.solid?.on) {
      if (inHull(x, y, shapeBox(m).map(([cx, cy, cz]) => pr(cx, markHeight(m) + cy, cz)))) return true;
      return finger > 0 && inside(x, y, [a[0] - finger * 0.45, a[1] - finger, finger * 0.9, finger]);
    }
    const k = Math.cos(m.turn || 0);
    return inside(x, y + Math.tan(m.turn || 0) * Math.sin(view.pitch) * (x - a[0]), [a[0] - (w * k) / 2, a[1] - h, w * k, h]);
  };
  /* How far off a building is drawn at a point of its picture: the face of its 3D shape there, or else the card of its
     painting, which leans as `crown` has it. Only asked at a tap or a pointer's move, of those that are under it */
  const MISSED = 1e9;
  const card = new T.Plane(), flank = new T.Vector3(), upright = new T.Vector3(), foot = new T.Vector3(), struck = new T.Vector3();
  function depth(m, x, y) {
    shoot(x, y);
    const face = m.solid?.on && ray.intersectObject(m.solid.mesh, false)[0];
    /* a fountain is drawn before what is close to it (fountains.js) */
    if (face) return face.distance - (m.fountain ? AHEAD : 0);
    const a = lean();
    upright.setFromMatrixColumn(cam.matrixWorld, 1).multiplyScalar(a);
    upright.y += 1 - a;
    flank.setFromMatrixColumn(cam.matrixWorld, 0).cross(upright).normalize();
    card.setFromNormalAndCoplanarPoint(flank, foot.set(m.q[0], markHeight(m), m.q[1]));
    const flat = ray.ray.intersectPlane(card, struck) ? struck.distanceTo(ray.ray.origin) : MISSED;
    /* where the box of a shape has no face of it, nothing of it is drawn: whatever is, is in front */
    return m.solid?.on ? MISSED + flat : flat;
  }
  /* On the 3D view the building that is drawn in front takes the point. Over the app's map each has a finger-sized area,
     which can overlap another's, so there the nearest wins */
  /* `room`: with the room that a finger is given round a small one */
  /* is a point on a building as it lies at rest, neither grown nor on a risen town? */
  function atRest(m, x, y) {
    const yy = up ? markHeight(m) : 0;
    const q = m.rest || m.q;
    const a = inFront(q[0], yy, q[1]);
    const h = a[1] - crown(q, yy, m.H * m.size * (up ? TOWN_POP : 1))[1];
    return onto(m, x, y, a, (h * m.W) / m.H, h);
  }
  /* The building the mouse is on keeps it while the pointer is on it, as it stands now or as it stood at rest. Another takes it
     on a raised town where its picture is drawn in front of that one, or where that one lies at rest and this one does not: so under a still pointer
     nothing goes to and fro */
  /* a building under this share of its neighbour's height */
  const DWARFED = 0.6;
  const shapeTall = (m) => m.H * m.size * (m.solid?.on ? (m.solid.shape.size ?? SHAPE_SIZE) : 1);
  function markAt(x, y, room = true) {
    const found = markOn(x, y, room);
    const held = one?.mesh?.visible && every.includes(one) && (!up || one.town === up) ? one : null;
    if (!held) return found;
    /* growing never takes the ground of a much smaller neighbour, which would be lost behind it: it is as though nothing had grown */
    const beneath = up && held.solid?.on ? markOn(x, y, room, null, held) : null;
    if (beneath && beneath !== held && shapeTall(beneath) < shapeTall(held) * DWARFED) return beneath;
    if (found === held) return found;
    /* one that has grown so that a gap in its shape is here keeps the pointer: else it would go to and fro */
    if (up && found && markOn(x, y, false, found)) {
      const behind = depth(held, x, y);
      if (behind < MISSED && depth(found, x, y) < behind) return found;
    }
    const rest = atRest(held, x, y);
    if (!rest && !markOn(x, y, false, held)) return found;
    return found && !rest && atRest(found, x, y) ? found : held;
  }
  /* as `pr`, but no place at all for what is behind the camera or right at it, which would be flung across the whole screen:
     so a tap is never on a building, a bus or a train that is not in front of the reader */
  function inFront(x, y, z) {
    const at = pr(x, y, z);
    return V.z > -1 && V.z < 1 ? at : [NaN, NaN];
  }
  /* what is under a point as things stand now; `only`: whether it is this one */
  /* `grown`: one that has grown under the mouse, asked about as it was before it did */
  function markOn(x, y, room, only = null, grown = null) {
    const on = dive.on;
    let best = null;
    let near = 1e9;
    let fore = null;
    let front = Infinity;
    for (const m of only ? [only] : every) {
      if (!m.mesh?.visible) continue;
      /* one that is asked about by itself counts at all the size it has grown to; the others do not, so that they are not in each other's way */
      const H = m.H * m.size * (only ? m.pop : Math.min(m.pop, 1.08 * (m.lift || 1)));
      if (H < 0.01 || (on && m.t !== dive.slug) || (up && m.town !== up)) continue;
      const a = inFront(m.q[0], markHeight(m), m.q[1]);
      if (Number.isNaN(a[0])) continue;
      const b = crown(m.q, markHeight(m), H);
      const raw = (a[1] - b[1]) * 1.02;
      /* never less than a finger needs once a tap is for the building */
      const least = room && (on || up || close()) ? (phone() ? 44 : 32) : 0;
      const hh = Math.max(raw, least);
      /* a tap on a bush at its corner is a tap on it */
      const wide = m.bushes ? 1.12 : 1;
      const ww = Math.max((hh * m.W * wide) / m.H, least * 0.9);
      /* a 3D shape is asked about where it is drawn, so the grown one is asked at the point moved out from its foot as far as it has grown */
      const back = m === grown ? Math.max(1, m.pop / (TOWN_POP * (m.lift || 1))) : 1;
      const [px, py] = [a[0] + (x - a[0]) * back, a[1] + (y - a[1]) * back];
      if (!onto(m, px, py, a, ww, hh, least)) continue;
      /* the front one wins where its own picture is; where only the room a finger is given reaches, the nearest */
      if (!on && onto(m, px, py, a, (raw * m.W * wide) / m.H, raw)) {
        const off = only ? 0 : depth(m, px, py);
        if (off < front) [fore, front] = [m, off];
        continue;
      }
      const d = Math.hypot(x - a[0], y - a[1] + raw / 2);
      if (d < near) {
        near = d;
        best = m;
      }
    }
    return fore || best;
  }
  /* a cow from a real collar can be pointed at and opened, like a building. The rest are only scenery */
  function cowAt(x, y) {
    let best = null;
    let near = 1e9;
    for (const h of W.herds) {
      if (h.going || !h.mesh.visible || !h.serials.length || (dive.on && h.town.slug !== dive.slug) || (up && h.town !== up)) continue;
      const yy = heightOf(h.town);
      for (const c of h.life.cows) {
        if (c.serial === null || c.serial === undefined || c.there < 0.5) continue;
        const q = [c.q[0] + h.dx, c.q[1] + h.dy];
        const a = inFront(q[0], yy, q[1]);
        const hh = Math.max((dive.on || up) && phone() ? 28 : 14, a[1] - crown(q, yy, h.H * c.k * (c.big || 1) * h.scale)[1]);
        const d = Math.hypot(x - a[0], (y - a[1] + hh / 2) * 1.2);
        if (Math.abs(x - a[0]) < (hh * 1.25) / 2 + 3 && y < a[1] + 4 && y > a[1] - hh - 4 && d < near) {
          near = d;
          best = { cow: c, herd: h };
        }
      }
    }
    if (!best) return null;
    return (best.cow.mark ||= best);
  }
  /* the nearest tree whose crown or trunk is under the point */
  function treeAt(x, y, only, lift) {
    let best = null;
    let front = -1;
    for (const town of only ? [only] : W.towns) {
      const yy = lift ?? heightOf(town);
      if (town.near > 0.5) continue;
      const look = (q, tx, ty, h) => {
        const a = pr(tx, yy, ty);
        if (a[1] < y || a[1] <= front || Math.abs(a[0] - x) > 60) return;
        const hh = a[1] - crown([tx, ty], yy, h)[1];
        if (y > a[1] - hh * 0.93 && Math.abs(x - a[0]) < hh * (y > a[1] - hh * 0.3 ? 0.1 : 0.3)) {
          best = q;
          front = a[1];
        }
      };
      for (const q of town.wood) if (q.up && !q.flat) look(q, q.x, q.y, q.h);
      const { x: xs, y: ys } = town.sketch.trees;
      for (let i = 0; i < xs.length; i++) {
        const h = crownOf(town, i);
        if (h) look((town.leaf ||= { t: town }), xs[i], ys[i], h);
      }
    }
    return best;
  }
  /* a town lifts and its buildings grow when pointed at, which could slide it out from under a still pointer.
     So it keeps hold while the pointer is on any part of it, either as it stands now or as it stood at rest */
  function covers(t, x, y) {
    if (onLand(t, x, y)) return true;
    const { origin: o, direction: d } = ray.ray;
    for (const yy of [0, -DEPTH * 0.5, -DEPTH]) {
      const u = (yy - o.y) / d.y;
      if (u > 0 && W.townOf([o.x + d.x * u, o.z + d.z * u]) === t) return true;
    }
    for (const yy of [heightOf(t), 0]) {
      if (treeAt(x, y, t, yy)) return true;
      for (const m of every) {
        if (m.t !== t.slug || (m.local && !m.mesh.visible)) continue;
        const a = pr(m.q[0], yy, m.q[1]);
        const hh = a[1] - crown(m.q, yy, m.H * m.size * 1.08)[1];
        if (onto(m, x, y, a, (hh * m.W) / m.H, hh)) return true;
      }
    }
    return false;
  }
  /* the town a point is clearly on, as the land lies at rest: there and a little round it */
  function restTown(x, y) {
    let town = null;
    for (const [dx, dy] of [[0, 0], [CLEARLY, 0], [-CLEARLY, 0], [0, CLEARLY], [0, -CLEARLY]]) {
      shoot(x + dx, y + dy);
      const { origin: o, direction: d } = ray.ray;
      const u = -o.y / d.y;
      const t = u > 0 ? W.townOf([o.x + d.x * u, o.z + d.z * u]) : null;
      if (!t || (town && t !== town)) return null;
      town = t;
    }
    return town;
  }
  function townAt(x, y) {
    const name = kit.label.townAt(x, y);
    if (name) return name;
    const m = markAt(x, y);
    if (m) return m.town;
    const own = townBy(hover);
    if (own && covers(own, x, y)) return restTown(x, y) || own;
    const q = treeAt(x, y);
    if (q) return q.t;
    shoot(x, y);
    return ray.intersectObjects(W.towns.filter((t) => t.mesh).map((t) => t.mesh))[0]?.object.userData.town || null;
  }

  /* what a tap on the town that stands by itself is on: a building or a real cow, its trees or the woodland under them,
     or just its land */
  function under(x, y) {
    const c = cowAt(x, y);
    /* a real cow beside a small building is not lost in the room that it is given */
    const m = markAt(x, y, !c);
    if (m) return { kind: 'place', link: m.link, m };
    if (c) return { kind: 'cow', serial: c.cow.serial };
    if (treeAt(x, y, up)) return { kind: 'trees' };
    const p = onLand(up, x, y);
    if (!p) return null;
    return W.forest.some((r) => inPoly(p.x, p.z, r)) ? { kind: 'trees' } : { kind: 'land' };
  }

  /* ---------- touch and mouse, on the 3D view ---------- */
  /* a ripple through a town's trees from a point on it */
  function stirred(t, from, amount) {
    const u = t.uniforms[0];
    u.kick.value = 0;
    u.amp.value = amount;
    u.from.value.set(...from);
  }
  /* a shove: the town jumps, its trees ripple away from the point and its cows look up, or run */
  function shove(t, x, y, amount, jump, run) {
    if (calm()) return;
    const p = x === undefined ? null : onLand(t, x, y);
    anim[t.i].v += jump;
    const from = p ? [p.x, p.z] : t.c;
    stirred(t, from, amount);
    for (const h of W.herds) if (h.town === t) h.life.startle(from, run);
  }
  function point(t, x, y) {
    if (owns && !up) t = null;
    const slug = t?.slug || null;
    if (slug === hover) return;
    host.onPoint?.(slug);
    hover = slug;
    hoverAt = now;
    dwelt = null;
    if (t) shove(t, x, y, S.hoverTrees, S.hoverKick * roomy(), false);
  }
  function choose(t, x, y) {
    going = t;
    hasten(t);
    host.onTown(t.slug, { x, y });
  }
  const live = () => shown === 1 && !dive.on && !!kit;
  /* on its way in or out: a tap now would be on something else by the time it was seen */
  const settledIn = () => !flight && (!up || !staging);
  const cursor = (c) => {
    if (canvas.style.cursor !== c) canvas.style.cursor = c;
  };
  /* seen from this near a tap is on what it is on, not on the whole town */
  const close = () => view.dist < room * CLOSE;
  /* With the whole forest in view the towns come first: a bus or a train is a few pixels long there, so the tap has to
     be nearly on it, and only a real one takes it */
  const afar = () => !up && !close();
  /* a bus or a carriage is hit anywhere on what is drawn of it, with a finger's room round it: [at least this far from
     its middle line, this far past what is drawn] */
  const reach = () => (afar() ? [0, always() ? 8 : 6] : always() ? [22, 10] : [14, 4]);
  /* the live bus under a point */
  const busUnder = (x, y) => kit.buses.at(x, y, ...reach(), inFront);
  /* The train under a point: the line it is on, and its id, which is null while it is a made-up one */
  const trainUnder = (x, y) => {
    const targets = real.length ? targetsFor(W, real) : null;
    const idOf = (c) => (targets ? trainAt(W, targets, [c.x, c.z], c.r) : null);
    const cars = afar() ? kit.fleet.running.filter(idOf) : kit.fleet.running;
    const drawn = cars.map((c) => shownAs({ ...c, key: c, y: c.y0 }, inFront));
    let car = busAt(drawn, x, y, ...reach());
    /* on a building's own picture, only the carriage's own body wins over it, not the finger's room round that */
    if (car && (up || (visit && close())) && markOn(x, y, false)) car = busAt(drawn, x, y, 0);
    return car && { line: lineOf(car.r), id: idOf(car) };
  };
  /* a bus or a train: what a tap opens wherever it has got to */
  const riding = (x, y) => busUnder(x, y) || trainUnder(x, y);
  /* what a press went down on: it may have moved on by the time the finger is lifted */
  let pressed = null;
  /* the app's panel for a bus or a train goes by these (js/places-map.js) */
  const announce = (type, detail) => document.dispatchEvent(new CustomEvent(type, { detail }));
  /* What a tap here does, and whether at once: it may be the first of two, which come nearer. Null for nothing */
  function tapped(x, y, rode) {
    /* a tap on a bus shows the way it has still to go; on it again, or anywhere else, takes that away. The app's pins and
       the towns' names stand over it */
    const covered = up || visit || owns ? !!host.pin?.(x, y) : !!kit.label.townAt(x, y);
    const bus = covered ? null : rode?.bus || busUnder(x, y);
    if (bus) return { now: true, act: () => {
      kit.buses.pick(bus);
      /* the same one again lets it go */
      if (!kit.buses.picked) announce('places-map-tap');
    } };
    kit.buses.pick(null);
    const train = covered ? null : rode?.train || trainUnder(x, y);
    if (train) return { now: true, act: () => announce('places-train-pick', train) };
    announce('places-map-tap');
    /* over the forest with the app's own places on it a tap is for a pin of theirs, or for nothing */
    if (owns && !up && !visit) {
      const pin = host.pin?.(x, y);
      return pin ? { now: true, act: pin } : null;
    }
    /* with a place open its own building only hops, also one that stands too far off to stand for it */
    const own = (m) => !!visit && !!m && (m === visit.m || visit.links.includes(m.link)) && { now: true, act: () => void (!calm() && nudge(m, S.markKick)) };
    if (up) {
      /* the app's own pins stand over everything on the land */
      const pin = host.pin?.(x, y);
      if (pin) return { now: true, act: pin };
      const what = under(x, y);
      if (!what) return null;
      const { slug } = up;
      const hops = own(what.m);
      if (hops) return hops;
      /* between the houses, trees or not, is open ground */
      if (visit && (what.kind === 'trees' || what.kind === 'land')) {
        const [px, pz] = floor(x, y, leaned(view), [0, 0]);
        return { act: () => host.onOpen({ kind: 'ground', at: lonLat(px, pz), slug }) };
      }
      /* the cow whose page is open: it is there already */
      if (visit && what.kind === 'cow' && what.serial === visit.cow) return { now: true, act: () => {} };
      /* its church can have no page but this one: that gives a hop */
      if (what.kind === 'land' || what.link === `/places/${slug}/`) {
        const hop = () => {
          if (what.m && !calm()) nudge(what.m, S.markKick);
          shove(up, x, y, S.trees * 0.6, S.kick * 0.3 * roomy(), false);
        };
        return { now: true, act: hop };
      }
      /* a building or a cow opens as a pin does, with no wait for a second tap */
      return { now: what.kind !== 'trees', act: () => host.onOpen({ kind: what.kind, link: what.link, serial: what.serial, slug }) };
    }
    /* a place that is open with the whole forest round it: as on the raised town, but for the buildings, which a tap is for only from near */
    if (visit) {
      const pin = host.pin?.(x, y);
      if (pin) return { now: true, act: pin };
      const m = markAt(x, y);
      const hops = own(m);
      if (hops) return hops;
      if (close() && m && m.link !== `/places/${m.t}/`) return { now: true, act: () => host.onOpen({ kind: 'place', link: m.link, slug: m.t }) };
      const c = close() ? cowAt(x, y) : null;
      if (c) return { now: true, act: () => void (c.cow.serial !== visit.cow && host.onOpen({ kind: 'cow', serial: c.cow.serial, slug: c.herd.town.slug })) };
      const p = floor(x, y, leaned(view), [0, 0]);
      const t = W.townOf(p);
      return t ? { act: () => host.onOpen({ kind: 'ground', at: lonLat(...p), slug: t.slug }) } : null;
    }
    /* London only bursts: nothing is chosen and the view stays */
    if (london.over(x, y)) return { now: true, act: () => londons.burst() };
    const name = kit.label.townAt(x, y);
    if (name) return { now: true, act: () => choose(name, x, y) };
    if (close()) {
      const m = markAt(x, y);
      if (m && m.link !== `/places/${m.t}/`) return { act: () => host.onOpen({ kind: 'place', link: m.link, slug: m.t }) };
      const c = m ? null : cowAt(x, y);
      if (c) return { act: () => host.onOpen({ kind: 'cow', serial: c.cow.serial, slug: c.herd.town.slug }) };
    }
    /* anywhere on a town, its buildings and cows included, opens the town */
    const t = townAt(x, y);
    return t ? { act: () => choose(t, x, y) } : null;
  }
  /* a tap that is waiting to see whether another follows it */
  let waiting = null;
  function carryOn() {
    const { act, timer } = waiting;
    clearTimeout(timer);
    waiting = press = null;
    if (live() && settledIn()) act();
    changed();
  }
  const forget = () => {
    clearTimeout(waiting?.timer);
    waiting = null;
  };
  const listeners = {
    pointerdown(e) {
      if (!live()) return;
      const [x, y] = [e.offsetX, e.offsetY];
      const touch = e.pointerType !== 'mouse';
      const stops = takeOver();
      pressed = null;
      canvas.setPointerCapture(e.pointerId);
      const first = !grip.size;
      const how = grip.down(e.pointerId, x, y, { touch, stops, turns: !touch && (e.button === 2 || e.shiftKey), once: london.over(x, y) });
      if (waiting) {
        if (how !== 'again') return carryOn();
        forget();
      }
      if (!first || how === 'stopped' || !settledIn()) {
        press = null;
        if (up) one = null;
        return;
      }
      /* what is under a bus or a train is left alone */
      pressed = { bus: busUnder(x, y), train: trainUnder(x, y) };
      if (pressed.bus || pressed.train) {
        press = one = null;
        return;
      }
      /* it answers at once, whatever the tap turns out to be: a finger grows what it is on, as a mouse does by pointing */
      if (up || (!owns && (touch || visit) && close())) one = up && host.pin?.(x, y) ? null : markAt(x, y) || cowAt(x, y);
      if (up || visit || owns) return;
      const t = one ? null : townAt(x, y);
      press = t?.slug || null;
      if (t) hasten(t);
      if (t) shove(t, x, y, S.trees * 0.29, 0, false);
    },
    pointermove(e) {
      if (!live()) return;
      const [x, y] = [e.offsetX, e.offsetY];
      if (grip.has(e.pointerId)) {
        if (!grip.move(e.pointerId, x, y)) return;
        if (phoneTownEdges() && grip.size === 1 && !e.shiftKey && (e.pointerType !== 'mouse' || e.buttons === 1)) nextPan = true;
        press = null;
        if (up || e.pointerType !== 'mouse') one = null;
        cursor('grabbing');
        return;
      }
      if (e.pointerType !== 'mouse' || grip.size || opening) return;
      listed = null;
      const onLondon = london.point(x, y, now, calm());
      if (onLondon) changed();
      /* a building that has just grown keeps hold until the pointer has really moved */
      if (one && caught && Math.hypot(x - caught[0], y - caught[1]) < 14) return;
      const before = one;
      const t = up || visit || owns ? null : townAt(x, y);
      /* over a bus or a train nothing rises or settles: a town that rose would carry it away from the pointer */
      if (!up && !riding(x, y)) point(t, x, y);
      const pin = (up || owns) && settledIn() && !!host.pin?.(x, y);
      one = pin || !settledIn() || (owns && !up) || (visit && !up && !close()) || (!up && !visit && kit.label.townAt(x, y)) ? null : markAt(x, y) || cowAt(x, y);
      if (one !== before) caught = one ? [x, y] : null;
      const on = onLondon || (pin && !visit) || t || one || riding(x, y) || (up && !visit && settledIn() && under(x, y)?.kind === 'trees');
      cursor(on ? 'pointer' : 'grab');
    },
    pointerup(e) {
      if (!grip.has(e.pointerId)) return;
      const [x, y] = [e.offsetX, e.offsetY];
      const off = e.type !== 'pointerup';
      if (!off) grip.move(e.pointerId, x, y);
      const did = grip.up(e.pointerId, off);
      const was = [press, one];
      press = null;
      if (e.pointerType !== 'mouse') hover = one = null;
      else if (did === null) cursor('grab');
      if (did?.whole) return void (owns && up && !visit ? host.onNear?.(null) : api.home({ whole: true }));
      if (!did || did.twice || e.button === 2 || !live() || !settledIn()) return;
      const tap = tapped(x, y, pressed);
      if (!tap) return;
      if (did.held || tap.now) return tap.act();
      /* what it is on stays pressed until then */
      [press, one] = was;
      waiting = { act: tap.act, timer: setTimeout(carryOn, grip.AGAIN) };
    },
    pointerleave() {
      if (live() && !grip.size) {
        hover = one = caught = null;
        host.onPoint?.(null);
      }
    },
    wheel(e) {
      e.preventDefault();
      if (live()) takeOver();
      if (live() && settledIn()) grip.wheel(e.offsetX, e.offsetY, e.deltaY * (e.deltaMode ? 18 : 1), e.ctrlKey);
    },
    contextmenu(e) {
      e.preventDefault();
    },
  };
  listeners.pointercancel = listeners.pointerup;
  /* a trackpad's pinch, which is no wheel in Safari but three events of its own */
  for (const [type, is] of [['gesturestart', { starts: true }], ['gesturechange', {}], ['gestureend', { over: true }]])
    listeners[type] = (e) => {
      e.preventDefault();
      if (live()) takeOver();
      if (!live() || !settledIn()) return;
      const { left, top } = canvas.getBoundingClientRect();
      if (grip.pinched(e.clientX - left, e.clientY - top, e.scale, ((e.rotation || 0) * Math.PI) / 180, is)) {
        if (owns && up && !visit) host.onNear?.(null);
        else api.home({ whole: true });
      }
    };
  const tale = story({
    W, groups, scene, host, canvas, cam, to, size, phone, calm, fit, night: cutNight, changed, dive, aim, london: londons, art, using,
    everything: () => edges(),
    /* What the app's own map begins with, for the way into it (a town raised, as it is there) */
    whole: (slug) => whole(slug && townBy(slug)),
    tilt: () => S.tilt + (phone() ? 0.08 : 0),
    point: (slug) => live() && point(townBy(slug)),
    /* a town and all that stands on it, from its middle */
    /* `from`: where the ripple through its trees sets out, if not from its middle */
    hop: (t, amount, jump, kick, from) => {
      shove(t, undefined, 0, amount, jump, false);
      if (from && !calm()) stirred(t, from, amount);
      for (const m of t.marks) nudge(m, kick);
    },
    covers: () => shown === 1 && fade === 1,
    /* where "You" is on the screen, which nothing of the story's is laid over */
    youSpot: () => kit?.you.spot() || null,
    ready: () => all,
    up: () => !!up,
    detail: (slug) => detail(townBy(slug), false),
    framed: () => area().w / TOWN_WIDE,
    /* one of the other pubs and churches is as large as on its raised town */
    tallest: (m, ppu) => m.H * stature.landmark(ppu, far, area().w / TOWN_WIDE, m.life, m.small) * (m.local ? stature.fullSize(m, ppu, area().w / TOWN_WIDE) : 1),
    larger: (id) => {
      large = [id, ...large.filter((v) => v !== id)];
      art.larger(id).then((is) => is && changed()).catch(ignore);
    },
    /* the page has moved: false until there is something to move over */
    reframe: () => {
      if (kit && !up) frame();
      return !!kit;
    },
  });
  tale.guard(listeners, (x, y) => {
    const t = live() && settledIn() ? townAt(x, y) : null;
    if (t) choose(t, x, y);
  });
  /* what the reader does to the map is heard this way, on the canvas or passed on from what stands over it */
  const hear = (name, e) => {
    rouse();
    listeners[name](e);
    changed();
  };
  const hears = Object.keys(listeners).map((n) => [n, (e) => hear(n, e)]);
  for (const [n, f] of hears) canvas.addEventListener(n, f, { passive: !/^(wheel|contextmenu|gesture)/.test(n) });

  const glass = (on) => {
    canvas.style.pointerEvents = on ? 'none' : 'auto';
    if (on) cursor('');
    hover = listed = named = press = one = caught = null;
    kit?.buses.pick(null);
    forget();
    grip.clear();
  };
  function reset() {
    // The reader may have changed Reduce Motion since the previous frame.
    // A new move must use that preference, not the cached animation setting.
    askedAt = -1e9;
    nextPan = false;
    after = flight = null;
    allUp();
    kit?.label.clear();
    finish(false);
  }
  /* true once this move is over, false if another took its place */
  const landing = () => {
    finish(false);
    return new Promise((r) => {
      finished = r;
    });
  };
  /* something else was asked for in the middle of a move that cannot be turned round: that is got over with first */
  function next(what) {
    after = what;
    dive.hurry();
    return landing();
  }
  function onward() {
    const [what, done] = [after, finished];
    after = finished = null;
    what().then((v) => done?.(v));
  }
  /* from a place back to where the reader was in the town */
  function unvisit() {
    reset();
    grip.clear();
    visit = null;
    frame();
    /* Community is not a town's page: back among the reader's pins is to the view its town was raised in */
    if (owns && keptUp?.t === up) Object.assign(to, keptUp.view);
    fly(VISIT);
    if (flight) flight.low = true;
    return landing();
  }
  /* what stands for a place: its building in `town`, unless that stands too far off */
  const builtFor = (town, links) => town.marks.find((o) => !o.off && !o.veiled && links.includes(o.link) && (!o.local || art.ready(o.pic))) || null;
  /* The building of the open place has come up after the place was opened: it is what stands for it now, in place of its pin, so it is
     what the camera frames, as when the place is opened again. A view that the reader has moved stays as it is */
  function cameUp(m) {
    if (visit && !visit.m && !m.off && m.town === visit.town && visit.links.includes(m.link)) restand();
  }
  /* Looks again at what stands for the open place, and where: a building that comes up, or that the owner's file moves */
  function restand() {
    if (!visit || visit.cow !== null) return;
    const still = !visit.free && !!visit.view && to.dist === visit.view.dist && PARTS.every((k) => to[k] === visit.view[k]);
    const m = builtFor(visit.town, visit.links);
    Object.assign(visit, { m, p: m ? m.p : visit.real });
    /* and it is turned to what now stands for it, as when it is opened again */
    if (still && visit.look) visit.yaw = facing(m) ?? YAW;
    readied(m);
    if (!still) {
      visit.view = spotted();
      visit.near = under0(visit.view).far;
      return;
    }
    leader.forget();
    visit.held = true;
    frame();
  }
  /* What it is going to see there is on its way before it arrives: the painted fronts, the large picture of the landmark and the ground */
  function readied(m) {
    close1.ask();
    if (m) art.larger(m.pic).then((is) => is && changed(), ignore);
    large = m && !m.fountain ? [m.pic, ...large.filter((id) => id !== m.pic)] : large;
    if (flight) closer().catch(ignore);
  }
  const parts = (name) => {
    const [kind, slug] = name.split(':');
    return { kind, t: townBy(slug) };
  };

  /* how much of the ground in the clear part of the screen has its painting from close to, 0 to 1 */
  function closeShare(o = near) {
    if (!o.at) return 0;
    const a = area();
    const [x0, z0, x1, z1] = o.at;
    const [ex, ez] = [(x1 - x0) * o.edge.value * 0.5, (z1 - z0) * o.edge.value * 0.5];
    let [has, all] = [0, 0];
    for (let i = 0; i < 100; i++) {
      const [x, z] = floor(a.x + (a.w * ((i % 10) + 0.5)) / 10, a.y + (a.h * (Math.floor(i / 10) + 0.5)) / 10, view, [0, 0]);
      if (x < PAD[0] || x > PAD[2] || z < PAD[1] || z > PAD[3]) continue;
      all++;
      if (x >= x0 + ex && x <= x1 - ex && z >= z0 + ez && z <= z1 - ez) has++;
    }
    return all ? has / all : 1;
  }

  const api = {
    tale,
    slugs: W.towns.map((t) => t.slug),
    /* Make what a screen needs, or say whether it is there: "opening", what that begins on;
       "forest", all of it, or "town:<slug>" with that town raised by itself */
    make(name) {
      const { kind, t } = parts(name);
      if (kind === 'opening') return begins();
      if (kind === 'forest') return forest();
      return kind === 'town' && t ? alone3d(t) : town(t?.slug);
    },
    has(name) {
      const { kind, t } = parts(name);
      if (kind === 'forest' || kind === 'opening') return all || (begun && kind === 'opening');
      return kind === 'town' ? !!t?.made && !!(land.small || t.own.full) : !!t?.ready && herded !== null;
    },
    get visible() {
      return shown > 0 || fade > 0;
    },
    /* in view again after `release`. A raised town has a ground of its own */
    back() {
      attended = '';
      if (!up) refine();
      changed();
    },
    get moving() {
      return (shown > 0 || fade > 0) && moving();
    },
    /* the camera has come to a raised town, where what stands on it still springs, and the town still settles to the middle
       of what the panel leaves, by a few pixels in all: its own streets are not to wait for that */
    get landed() {
      if (!up || shown !== 1 || fade !== shown || stir > 0.6 || after || flight || staging || dive.on || grip.busy || bound()) return false;
      const m = middle();
      return view.dist === to.dist && PARTS.every((k) => view[k] === to[k]) && Math.hypot(m.x - off.x, m.y - off.y) < 4;
    },
    /* the opening is on: what is still to be made for the forest is made during it */
    get opening() {
      return !!growth;
    },
    /* the app's own map is wholly hidden, so it need not be drawn */
    get covering() {
      return shown === 1 && fade === 1 && !dive.clear;
    },
    /* the phone has been tilted: no sign of the reader, as a sensor's noise is none */
    sway(follow) {
      tilts = follow;
      tilting = true;
    },
    /* the reader is here, or something was asked of the map */
    touch() {
      rouse();
      rested = 0;
    },
    /* what hides the map has moved: a picture that left that unpainted is painted again at once */
    uncover() {
      if (masked) wake(true);
    },
    /* something the app knows may have changed: the cows are looked at again */
    fresh() {
      /* what the app has drawn may be where one of the next towns' names stands */
      nextSeen = '';
      checkHerds();
      return !!kit?.you.stale || (calm() && turnedAway());
    },
    /* the whole forest, from nothing: the first time (`animate`) its towns spring up out of the flat land. `still`: only how that begins.
       On the homepage it takes the place of a picture of the standing forest, and wakes up there (`wakes`, and `until`, story/story.js) */
    open({ animate = false, still = false, wakes = false, until = null } = {}) {
      reset();
      handoffLens = null;
      dive.stop();
      stage(null, true);
      glass(false);
      standHere();
      tale.unrest();
      frame();
      Object.assign(off, middle());
      checkHerds();
      shown = 1;
      eye = '';
      if (still || (animate && !calm())) {
        begin(still);
        return landing();
      }
      refine();
      veil = 1;
      Object.assign(view, to);
      if (!tale.on) return Promise.resolve(true);
      for (const m of W.marks) Object.assign(m, { pop: 1, speed: 0 });
      return tale.wake(wakes, until);
    },
    /* One town raised by itself. From the forest, or from another town, it springs up where it was tapped as the camera
       moves in and the others drop away; from the app's map it comes up out of it, or (not `animate`) fades in */
    enter({ slug, x, y, animate = true, keep = false, stay = false, fromFlat = null, gentle = false, townHandoff = false, routeAnchor = null }) {
      const t = townBy(slug);
      const showing = shown || fade;
      /* up among the app's own places, with what is in the middle of the view staying put: its land rises under the camera */
      if (stay && !up && !visit && shown && !dive.on) {
        const at = under0(view, 0);
        const byReader = strayed;
        reset();
        close1.load(t).catch(ignore);
        checkHerds();
        stage(t);
        frame();
        const v = over0(at, view.yaw, view.pitch, S.lift);
        Object.assign(to, v, { dist: clamp(v.dist, nearest0, room) });
        keptUp = { t, view: { ...to }, far: at.far, byReader };
        fly(INTO);
        if (flight) Object.assign(flight, { low: true, high: [0, S.lift], kept: true });
        shown = fade = 1;
        hasten(t);
        return landing();
      }
      if (up === t && shown && !after && (!dive.on || dive.back)) {
        if (visit) return unvisit();
        return finished ? landing() : Promise.resolve(true);
      }
      if (shown && dive.back) return next(() => api.enter({ slug, x, y }));
      if (shown && dive.on && !dive.clear && dive.slug !== slug) {
        dive.home();
        return next(() => api.enter({ slug, x, y }));
      }
      reset();
      /* a town that is come to is seen whole, wherever the reader had gone in it before */
      grip.clear();
      /* for one of its places, tapped on the forest: Back goes to the forest as it was seen */
      if (keep) resume = strayed && !up && !visit ? { ...view } : null;
      if (strayed) host.onAway?.((strayed = false) || null);
      close1.load(t).catch(ignore);
      glass(false);
      standHere();
      checkHerds();
      land.wanted ||= all;
      if (shown && !dive.on) {
        const hit = x === undefined ? null : onLand(t, x, y);
        /* back from one of its places, seen with the whole forest round it, to all of the town */
        const from = visit?.town === t ? visit : null;
        stage(t);
        shove(t, hit ? x : undefined, y, S.trees, S.kick, true);
        frame();
        fly(from ? VISIT : INTO);
        if (from && flight) Object.assign(flight, { low: true, high: [0, S.lift] });
        shown = fade = 1;
        hasten(t);
        return landing();
      }
      const same = showing && dive.on && dive.slug === slug;
      if (!same || dive.clear) stage(t, true);
      shown = 1;
      eye = '';
      if (calm() || (!animate && !same)) {
        dive.stop();
        frame();
        Object.assign(view, to);
        Object.assign(off, middle());
        for (const m of t.marks) Object.assign(m, { pop: TOWN_POP, full: 1, speed: 0 });
        anim[t.i].y = S.lift;
        handoffLens = null;
        if (fromFlat && !calm()) {
          const flat = dive.above(fromFlat);
          // The ground is raised but the camera's first view of it must be the same as the flat picture.
          // The following visit is a single flight from this view, not from a whole-town intermediate shot.
          Object.assign(view, over0({ x: flat.x, z: flat.z, far: flat.dist }, flat.yaw, fromFlat.pitch || flat.pitch, S.lift), { free: 0 });
          handoffLens = flat.optical;
          if (townHandoff) {
            // The previous, tilted picture is still underneath. The very first
            // textured view has the same projection, then rises to the town.
            fly(routeTravelTime(view, to, S.lift, S.lift));
            if (flight) {
              Object.assign(flight, { low: true, firstFrame: true });
              const point = routeAnchor?.every(Number.isFinite) ? xy(...routeAnchor) : null;
              const from = point && routePoint(view, S.lift, point, focal(handoffLens), routeOffset(view, off, handoffLens), size());
              if (from) flight.routeAnchor = { point, from };
            }
          }
        }
        if (!animate) fade = townHandoff ? 1 : 0;
        return landing();
      }
      if (!same) {
        dive.stop();
        dive.stand(slug);
        Object.assign(view, dive.above(host.viewport()));
      }
      fade = 1;
      if (dive.clear) buried(t.c);
      dive.home(true, gentle);
      return landing();
    },
    /* Into the app's map: the raised town falls, or from the forest `slug` does. `link` is a page being opened: its building shrinks towards
       its pin and goes */
    drop({ slug, link, gentle = false, routeAnchor = null } = {}) {
      const t = (dive.on && townBy(dive.slug)) || up || visit?.town || townBy(slug);
      if (!t || !shown || (slug && t.slug !== slug) || dive.clear) return Promise.resolve(false);
      const point = gentle && routeAnchor?.every(Number.isFinite) ? xy(...routeAnchor) : null;
      const from = point && pr(point[0], heightOf(t), point[1]);
      const anchor = from && V.z <= 1 ? { point, from } : null;
      reset();
      glass(true);
      const mark = (link && every.find((m) => m.town === t && m.link === link)) || null;
      if (!up && !dive.on) resume = strayed && !visit ? { ...view } : null;
      visit = null;
      if (!dive.on) dive.go({ slug: t.slug, mark, gentle, anchor });
      else {
        if (dive.back) dive.turn();
        dive.focus({ mark });
      }
      return landing();
    },
    /* Is the app's map, as it is now, a view of this land? Then the forest can come up out of it */
    get over() {
      const { x, z } = dive.above(host.viewport());
      return all && x > PAD[0] && x < PAD[2] && z > PAD[1] && z < PAD[3];
    },
    /* back to the whole forest: from a town, or up out of the app's map whatever that is showing. `again`: to the forest as
       it was seen when what is showing was opened from it. `fromFlat`: the app's map is turned or leans back: no sheet of it can
       lie on the land, so the forest is there at once, seen just as that map was, and the camera goes back from there */
    leave({ again = false, stay = false, fromFlat = null } = {}) {
      if (!all || (!shown && (calm() || !api.over))) return Promise.resolve(false);
      if (fromFlat && !shown && !calm()) {
        const flat = dive.above(fromFlat);
        reset();
        grip.clear();
        dive.stop();
        glass(false);
        standHere();
        checkHerds();
        land.wanted = true;
        stage(null, true);
        if (!again) resume = null;
        homeward();
        Object.assign(off, middle());
        Object.assign(view, over0({ x: flat.x, z: flat.z, far: flat.dist }, flat.yaw, fromFlat.pitch || flat.pitch, 0), { free: 0 });
        handoffLens = flat.optical;
        shown = fade = 1;
        eye = '';
        fly(BACK);
        if (flight) Object.assign(flight, { low: true, high: [0, 0], firstFrame: true, kept: resumed });
        return landing();
      }
      /* drawn back from a town raised among the app's own places: it goes down under the camera, which stays */
      if (stay && up && !visit && shown && !dive.on) {
        const high = high0();
        const at = under0(view, high);
        reset();
        resume = null;
        standHere();
        checkHerds();
        land.wanted = true;
        stage(null);
        frame();
        const v = over0(at, view.yaw, view.pitch, 0);
        Object.assign(to, v, { dist: clamp(v.dist, nearest0, room) });
        fly(BACK);
        if (flight) Object.assign(flight, { low: true, high: [high, 0], kept: true });
        return landing();
      }
      if (!again && !dive.back) resume = null;
      if (!shown) {
        const v = dive.above(host.viewport());
        const far = (t) => Math.hypot(t.c[0] - v.x, t.c[1] - v.z);
        const t = W.townOf([v.x, v.z]) || W.towns.reduce((a, b) => (far(b) < far(a) ? b : a));
        dive.stop();
        dive.stand(t.slug);
        Object.assign(view, v);
        eye = '';
      }
      if (!up && !visit && !after && (!dive.on || dive.back)) return finished ? landing() : Promise.resolve(true);
      if (dive.back || (dive.on && !dive.clear)) {
        glass(false);
        dive.home();
        return next(() => api.leave({ again }));
      }
      reset();
      glass(false);
      standHere();
      checkHerds();
      land.wanted = true;
      shown = fade = 1;
      if (dive.on) {
        const { x, z } = dive.above(host.viewport());
        stage(null, true);
        buried([x, z]);
        dive.home();
      } else if (up || visit) {
        stage(null);
        /* to where the forest was seen from, where a place was opened from it */
        const kept = !!resume;
        homeward();
        fly(BACK);
        if (flight) flight.kept = kept;
      }
      return landing();
    },
    /* back to the whole of the forest, or of the raised town, from wherever the reader has gone in it. From round a place that has been
       gone down to it is back to that, unless the town was pinched away to its `whole` */
    // Map controls read this small camera state rather than the diagnostic state getter.
    get bearing() { return view.yaw * 180 / Math.PI; },
    get northLocked() { return !!(told && visit?.northUp && !visit.free); },
    get canFollowHeading() { return !!(told && visit && !visit.free && Number.isFinite(told.heading)); },
    faceNorth() {
      if (!live() || !settledIn() || grip.busy) return false;
      takeOver();
      if (told && visit && !visit.free) {
        // Orientation is independent of route follow.
        visit.northUp = !visit.northUp || told.heading === null;
        visit.held = true;
        changed();
        return true;
      }
      grip.clear();
      const yaw = Math.round(view.yaw / (2 * Math.PI)) * 2 * Math.PI;
      Object.assign(to, over0(under0(view), yaw, view.pitch), { free: view.free });
      fly(TURN_IN);
      changed();
      return true;
    },
    // Keyboard and visible zoom controls use the same centre, distance and bounds as gestures.
    keyboard(key) {
      if (!live() || !settledIn() || grip.busy) return false;
      takeOver();
      const a = area(), x = a.x + a.w / 2, y = a.y + a.h / 2;
      if (key === '+' || key === '-') {
        grip.wheel(x, y, key === '+' ? -120 : 120, false);
      } else {
        const dx = key === 'ArrowLeft' ? -64 : key === 'ArrowRight' ? 64 : 0;
        const dy = key === 'ArrowUp' ? -64 : key === 'ArrowDown' ? 64 : 0;
        if (!dx && !dy) return false;
        const v = { ...view };
        const here = floor(x, y, leaned(v), [0, 0], middle(), high0());
        const there = floor(x + dx, y + dy, leaned(v), [0, 0], middle(), high0());
        v.x += there[0] - here[0];
        v.z += there[1] - here[1];
        const { x: bx, z: bz } = bounds(v, {});
        Object.assign(to, v, { x: bx, z: bz });
        if (visit) visit.free = true;
        fly(NEARER);
      }
      changed();
      return true;
    },
    home({ whole = false } = {}) {
      if (!live() || flight) return Promise.resolve(false);
      /* from a town raised among the app's own places it is back to all of them: in it, where it has them all, else on the forest */
      if (owns && up && !visit) {
        if (soleTown() !== up) {
          host.onNear?.(null, { back: true });
          return Promise.resolve(true);
        }
        reset();
        grip.clear();
        frame();
        const all = framed0();
        const v = over0({ x: all.x, z: all.z, far: all.dist }, all.yaw, all.pitch, S.lift);
        Object.assign(to, v, { dist: clamp(v.dist, nearest0, room) });
        keptUp = { t: up, view: { ...to }, far: all.dist, byReader: false };
        fly(HOME, true);
        if (flight) flight.low = true;
        return landing();
      }
      if (whole) chosen = null;
      reset();
      grip.clear();
      if (visit) visit.free = visit.held = false;
      leader.land();
      frame();
      if (whole) Object.assign(to, rests);
      fly(HOME, true);
      if (visit && flight) flight.low = true;
      return landing();
    },
    /* Down to one place in the raised town, in one move from wherever the reader has got to, or along the ground from the last one. `links`:
       its addresses, by which a landmark of the town is known. `enter` goes back to all of the town. When the way
       there comes from outside the town (`host.guide().wide`) the other towns come up round it on the way */
    visit({ lon, lat, links = [], cow = null, handoff = false }) {
      if ((!up && !visit) || !shown) return Promise.resolve(false);
      if (dive.on) return next(() => api.visit({ lon, lat, links, cow, handoff }));
      const town = up || visit.town;
      const m = builtFor(town, links);
      const from = visit;
      /* a cow is where she is drawn, a little way from her collar */
      const beast = cow === null ? null : cowOf(cow, town);
      reset();
      grip.clear();
      /* with no way there to show, it is turned as the town is seen, however the reader had turned it */
      const way = host.guide?.();
      visit = { p: beast ? [...beast.c.q] : m ? m.p : xy(lon, lat), real: xy(lon, lat), cow, links, stands: !!beast, m, town, yaw: way ? view.yaw : facing(m) ?? YAW, look: !way, view: null, due: !!m, free: false, held: false, bend: 0 };
      /* one whose way there is not as the last one's was: out of the town or into it */
      if (way && !!way.wide === !!up) {
        widen(way.wide);
        if (handoff && flight) flight.firstFrame = true;
        readied(m);
        return landing();
      }
      leader.forget();
      frame();
      const [a, b] = [under0(view), under0(to)];
      const screens = (Math.hypot(a.x - b.x, a.z - b.z) * ppuAt(b.far)) / area().w;
      fly(from ? Math.min(ALONG[2], ALONG[0] + ALONG[1] * screens) : VISIT);
      if (flight) Object.assign(flight, { low: true, firstFrame: handoff });
      readied(m);
      return landing();
    },
    /* where the top of a real cow is on the screen: the one with this serial number on the raised town, or the one whose page is
       open, who is where she was last seen if the feed has lost her. Null for none, and for one that is not drawn */
    cow(serial) {
      const town = visit?.town || up;
      const own = serial ?? visit?.cow;
      if (own === null || own === undefined || !town) return null;
      const found = cowOf(own, town);
      if (!found && !(visit?.cow === own && visit.stands)) return null;
      const h = found?.h;
      const q = found ? [found.c.q[0] + h.dx, found.c.q[1] + h.dy] : visit.p;
      const top = found ? crown(q, heightOf(town), h.H * found.c.k * (found.c.big || 1) * h.scale) : pr(q[0], heightOf(town), q[1]);
      return V.z > 1 ? null : [top[0], top[1]];
    },
    /* Which places of a town are chosen (`chosen`, above), before it is entered or while it is up; null: all of it. The camera goes there
       as part of the way it is on, or else in a move of its own */
    choose(choice) {
      const had = chosen;
      chosen = choice;
      if (!up || !shown || (!had && !choice)) return;
      const was1 = { ...to };
      frame();
      if (!flight && PARTS.some((k) => Math.abs(to[k] - was1[k]) > 1e-3)) {
        nextPan = false;
        fly(HOME);
      }
    },
    /* nearer to these [lon, lat] of the raised town, until they fill a good part of what no panel covers, or to the thickest of a crowd
       of them, and on until `count` says that three of their groups and pins stand in sight, or `need`. False when it is as near as it goes
       already */
    nearer(places, count, need = 3) {
      if (!(up || (owns && !visit)) || !live() || flight || view.dist < nearest0 * 1.06) return false;
      nextPan = false;
      const high = up ? heightOf(up) : 0;
      const on = places.map(([lon, lat]) => xy(lon, lat));
      const [a, m] = [area(), middle()];
      const crowd = on.length > CROWD ? Math.max(nearest0, view.dist / CROWDED) : 0;
      const mid = crowd
        ? thickest(on, (Math.min(a.w, a.h) * 0.4) / ppuAt(crowd))
        : [0, 1].map((k) => (Math.min(...on.map((q) => q[k])) + Math.max(...on.map((q) => q[k]))) / 2);
      const bend = view.pitch - leans(view.dist, 0);
      /* over the middle of them, from this far: how much of its share they take. A pin stands up from its place, so they are a
         little below the middle of the screen */
      const over = (dist) => {
        const v = { ...view, dist, pitch: leans(dist, bend) };
        const q = floor(a.x + a.w / 2, a.y + a.h / 2 + PIN / 2, v, [0, 0], m, high);
        v.x += mid[0] - q[0];
        v.z += mid[1] - q[1];
        if (crowd) return { v };
        aim(probe, v, m);
        const at = on.map(([x, z]) => pr(x, high, z, probe));
        const [w, h] = [0, 1].map((k) => Math.max(...at.map((p) => p[k])) - Math.min(...at.map((p) => p[k])));
        return { v, takes: Math.max(w / (a.w * PARTED[0]), h / (a.h * PARTED[1])) };
      };
      let [near, far] = [nearest0, crowd || Math.max(nearest0, view.dist * 0.6)];
      for (let i = 0; !crowd && i < 14; i++) {
        const half = Math.sqrt(near * far);
        if (over(half).takes > 1) near = half;
        else far = half;
      }
      grip.clear();
      let { v } = over(far);
      if (count && !crowd && count(lensAt({ ...v, ...bounds(v, { x: 0, z: 0 }) })) < need) v = parted(on, count, far * NEARER_STEP, need) || v;
      /* a group by the edge of the land: to where it may rest, or the next touch would push the land aside */
      const { x, z } = bounds(v, { x: 0, z: 0 });
      Object.assign(to, v, { x, z });
      fly(crowd ? CROWD_TIME : NEARER);
      return true;
    },
    /* the app's own places on the forest, [lon, lat] each, or null for none of that: the camera rests where it sees them all, and goes there
       now if the reader has not moved it */
    own(places, town = null, back = false) {
      const had = owns;
      sole = places ? town : null;
      nearAsked = '';
      const held = owns && !!places && strayed && !flight ? { ...to } : null;
      const was = JSON.stringify(shot);
      owns = !!places;
      mine = places || [];
      if (owns) hover = listed = named = press = one = caught = null;
      else keptUp = townAsked = null;
      /* left while a town was raised among them: that is seen whole, as it is on its own page */
      if (kit && had && !owns && up && !visit) {
        leftAt = { t: up, view: { ...to }, keptUp };
        frame();
        fly(HOME, true);
        changed();
      }
      /* back from something of that town's own that was tapped there: as it was left */
      if (kit && back && owns && !visit && leftAt?.t === up) {
        chosen = null;
        keptUp = leftAt.keptUp;
        Object.assign(to, leftAt.view);
        fly(HOME, true);
        changed();
      }
      if (owns) leftAt = null;
      if (!kit || up || visit) return;
      frame();
      if (held) Object.assign(to, held, { dist: clamp(held.dist, nearest0, room) });
      else if (shown === 1 && !dive.on && !opening && (was !== JSON.stringify(shot) || !owns)) fly(HOME, true);
      changed();
    },
    /* the raised town's buildings with these links hop: what was chosen is one of them */
    /* the reader's hand is on the app's map before the way into it is over */
    land: () => dive.land(),
    get melted() {
      return dive.melted;
    },
    hop(links) {
      if (!calm()) for (const m of every) if (m.town === up && links.includes(m.link)) nudge(m, S.markKick);
    },
    /* where the real trains are, as `targetsFor` takes it (live.js); none, and they all pretend */
    live(list) {
      real = list;
      kit?.fleet.steer(targetsFor(W, real));
    },
    /* the owner's sizes and places (buildings.js), where they were not here as the map was made */
    adjust(by) {
      adjust(W, by);
      /* one that is to be flat gives its shape and its sheet back, also one still on its way */
      for (const m of [...W.marks, ...W.locals]) {
        if (!m.flat) continue;
        if (m.solid) unshape(m);
        art.drop(`shaped/${m.id}`);
      }
      for (const m of every) {
        /* a shaped pub that already stands is placed again here; the rest as their town is made */
        seat(W, m);
        m.rails = sides(W, m.p, m.stand);
        if (m.solid) swing(m);
      }
      close1.adjusted();
      /* the open place may have its building now, or have lost it, and the app's pin goes by that */
      restand();
      changed();
      host.onMonuments?.();
    },
    /* the real buses, as `busTargets` takes them (buses.js); none, and neither they nor their lines are drawn */
    buses(list) {
      realBuses = list;
      kit?.buses.steer(list);
      /* or one that comes while the map is asleep with no bus on it would not be drawn */
      changed();
    },
    /* off the screen, over the app's own next move. `link` is the page being opened: its building shrinks towards its pin */
    hide({ link, toFlat = null } = {}) {
      reset();
      if (toFlat && shown && !dive.on && !calm()) {
        // A close route must not kick its ground towards the camera. Ease toward the flat ground camera
        // during the existing fade, so the two maps agree about the ground, scale and bearing.
        const flat = dive.above(toFlat);
        Object.assign(to, over0({ x: flat.x, z: flat.z, far: flat.dist }, flat.yaw, toFlat.pitch || flat.pitch), { free: 0 });
        fly(FADE, false, flat.optical);
        if (flight) flight.low = true;
      }
      const mark = dive.clear && link ? every.find((m) => m.t === dive.slug && m.link === link) : null;
      if (mark) dive.focus({ mark });
      shown = 0;
      glass(true);
      return fade ? landing() : Promise.resolve(true);
    },
    /* a finger or the mouse has gone down on what leads to this town: it is made ready now */
    /* null: nothing is wished for after all, and what was begun for it stops */
    named(slug) {
      if (!slug) named = null;
      const t = townBy(slug);
      if (!t || up || !live()) return;
      named = slug;
      hasten(t);
    },
    /* what is under a point, as a tap finds it: a live bus anywhere, else what is on a raised town */
    hit(x, y) {
      if (!live() || !settledIn()) return null;
      const key = busUnder(x, y);
      if (key) return { kind: 'bus', key };
      const train = trainUnder(x, y);
      if (train) return { kind: 'train', ...train };
      return up ? under(x, y) : null;
    },
    /* the picked bus is let go, as the app's panel for it is closed */
    letBusGo() {
      /* a stop keeps its ring even where its bus was never on the map */
      kit?.buses.mark(null);
      if (!kit?.buses.picked) return changed();
      kit.buses.pick(null);
      changed();
    },
    /* picks a bus as a tap would, for the app's panel. False where there is no such bus to see */
    /* how far along its way the bus `key` is, or undefined where it is not on the map */
    busReached: (key) => kit?.buses.reached(key),
    pickBus(key) {
      const is = !!kit?.buses.take(key);
      if (is) changed();
      return is;
    },
    /* the camera goes over to a stop of a town's land, [x, z] (stopsOf, buses.js), which is ringed. False while that town is not what shows */
    toStop(at, slug) {
      const t = townBy(slug);
      if (!t || !goesTo(at, t)) return false;
      kit.buses.mark(at, slug);
      return true;
    },
    // GPS is an actual coordinate, not the currently selected place. A raised town cannot show a reader outside it:
    // the app keeps the same panel and temporarily uses its flat map in that case.
    centreOn(lon, lat) {
      const at = xy(lon, lat);
      const town = W.townOf(at);
      if (!town || (up && up !== town)) return false;
      if (told && visit && !visit.free) return true;
      return goesTo(at, town);
    },
    /* the camera goes over to the bus `key`, or, where it is not on the map, to `geo` [lon, lat]; outside the land, to its edge. `slug`: the town that has to
       be what shows, '' for the whole forest */
    toBus(key, geo, slug) {
      const t = townBy(slug);
      return (t || !up) && goesTo(kit?.buses.spot(key) || xy(geo[0], geo[1]), t);
    },
    /* a row of the app's list of towns is pointed at, or null: none is any more */
    point(slug) {
      if (!slug && listed && listed === hover) point(null);
      listed = slug;
    },
    /* the app has painted its map. True when this one shows another place, so that it moves with it in the same frame */
    painted() {
      dive.painted();
      /* the pins of a raised town may be grouped afresh with nothing of the map moving: the neighbours' buttons are placed again */
      const pins = up && !dive.on ? `${host.pinKey?.()}` : '';
      if (pins !== pinsNow) {
        pinsNow = pins;
        changed();
      }
      if (shown) checkHerds();
      if (!dive.on || !(shown || fade)) return false;
      const at = dive.above(host.viewport());
      const where = `${at.x},${at.z},${at.dist},${at.yaw}`;
      const moved = where !== paintedAt;
      paintedAt = where;
      if (!dive.clear) return false;
      /* in use again, even when a frame of ours came first and is there already */
      if (moved) changed();
      Object.assign(view, at);
      return where !== seenAt;
    },
    /* a panel has changed size, and the picture moves over; or the whole screen has (`screen`), and it is framed afresh */
    resized(screen) {
      if (!kit) return;
      kit.label.forget();
      if (!shown || dive.clear) return;
      const { dist, x } = to;
      /* where the reader has the camera, or where it is on its way back to, stays */
      const held = flight ? flight.kept : dive.back ? resumed : strayed || (owns && !!up && !visit);
      const was = held && { ...to };
      frame();
      if (held) Object.assign(to, was, { dist: clamp(was.dist, nearest0, room) });
      if (opening && (screen || growth.still)) Object.assign(opening, { from: above(), to: { ...to } });
      if (dive.on || opening) return;
      if (!screen) {
        /* a move that was on its way to the old framing sets off again for this one from where it has got to */
        if (flight && Math.abs(to.dist - dist) + Math.abs(to.x - x) > 0.5) {
          const { low, high, kept, secs, t, firstFrame, lensTo } = flight;
          fly(Math.max(INTO / 2, secs - t), false, lensTo);
          if (flight) Object.assign(flight, { low, kept, firstFrame, high: high && [lerp(...high, ease(t / secs)), high[1]] });
        }
        return;
      }
      flight = null;
      handoffLens = null;
      Object.assign(view, to);
      Object.assign(off, middle());
    },
    gap,
    step,
    release,
    place,
    londons,
    flat,
    spread,
    /* A transient Search screen can return to the same camera, even after this engine was released and remade. */
    snapshotCamera() {
      const ground = under0(view, high0());
      return { x: view.x, z: view.z, dist: view.dist, yaw: view.yaw, pitch: view.pitch, free: view.free,
        centre: lonLat(ground.x, ground.z), groundScale: ppuAt(Math.max(0.01, ground.far)) * KX * 1000 };
    },
    restoreCamera(saved) {
      if (!shown || dive.on || flight || grip.busy || !saved ||
          !['x', 'z', 'dist', 'yaw', 'pitch'].every((key) => Number.isFinite(saved[key])) || saved.dist <= 0) return false;
      grip.clear();
      const { x, z, yaw, pitch, free } = saved;
      const target = { x, z, yaw, pitch, free, dist: clamp(saved.dist, nearest0, room) };
      Object.assign(to, target);
      Object.assign(view, target);
      Object.assign(off, middle());
      changed();
      stray();
      return true;
    },
    /* how the raised town is seen now, whether the camera is on its way or in the reader's hand, and how it is going to be seen */
    get lens() {
      const t = pinned();
      return { ...lensOf(camView, off, cam, t ? heightOf(t) : 0), moving: grip.busy || !!flight || staging || gliding || eyeNow() !== eye || bound() };
    },
    get ahead() {
      return ahead();
    },
    /* where "You" is on the screen, { foot, bubble, rise, cone }, or null */
    you: () => (shown ? kit?.you.spot() : null) || null,
    /* Where the forest is on the screen now, for the still picture of it (scripts/render-places-map-stills.js): the box its framing
       goes by, without a mouse and with one, and each of these [lon, lat]. `town`: the same for the raised town, without the room for pins,
       and the top of its land, which that room is over; `rests`: how far off it is seen from once it is framed */
    lies: (places) => ({
      rests: rests.dist,
      /* the painted buildings of the raised town: left, top, right, bottom */
      painted: up && keptInSight(up, YAW).length ? [keptInSight(up, YAW).map((p) => pr(...p))].map((at) => [Math.min, Math.min, Math.max, Math.max].map((f, i) => f(...at.map((q) => q[i % 2]))))[0] : null,
      town: up && [outline(up, YAW).map((p) => [...pr(...p.slice(0, 3)), p[3]])].map((at) => [...[Math.min, Math.min, Math.max, Math.max].map((f, i) => f(...at.map((q) => q[i % 2]))), Math.min(...at.filter((q) => q[2]).map((q) => q[1]))])[0],
      boxes: [true, false].map((still) => {
        const at = (growth ? lying() : edges(still)).map((p) => pr(...p));
        return [Math.min, Math.min, Math.max, Math.max].map((f, i) => f(...at.map((q) => q[i % 2])));
      }),
      at: places.map(([lon, lat]) => xy(lon, lat)).map((p) => pr(p[0], heightOf(W.townOf(p) || W.towns[0]), p[1])),
    }),
    plain() {
      plain = true;
      changed();
    },
    /* where the middle of each of these towns is on the screen now, on the flat land, and whether it has begun to spring up */
    springs: (slugs) => slugs.map(townBy).map((t) => ({ at: pr(t.c[0], FLAT, t.c[1]), up: !growth || growth.t >= t.born })),
    /* the trees of a town's woods and open land: where each stands on the screen, how tall it is there and on the land, and whether it is one of
       those that are there from far off */
    woodSpots: (slug) => close1.woods(townBy(slug)).map(({ x, y, high, first }) => {
      const [foot, top] = [pr(x, heightOf(townBy(slug)), y), crown([x, y], heightOf(townBy(slug)), high)];
      return { at: foot, tall: foot[1] - top[1], high, first, from: [x, y] };
    }),
    /* where on the screen each house, large building's corner and tree of a town's own that is drawn now stands */
    built: (slug) => close1.standing(townBy(slug)).map(([x, y]) => pr(x, heightOf(townBy(slug)), y)),
    /* For tests: how much of a town makes way for its pubs and churches */
    taken: (slug) => close1.taken(townBy(slug)),
    /* For tests: one layer of a town's own things (`homes`, `large` or `trees`) is drawn by itself, as it is and again with no plot
       cleared, and this is how many pixels of the two pictures differ: what the graphics card leaves out for its pubs and churches */
    cleared(slug, layer) {
      const t = townBy(slug),
        part = t.fine[layer],
        was = [],
        kept = [...t.stood.value];
      const set = (o, on) => { was.push([o, o.visible]); o.visible = on; };
      for (const o of scene.children) if (!o.isLight) set(o, o === groups[t.i]);
      for (const o of groups[t.i].children) set(o, o === part);
      const gl = R.getContext();
      const draw = () => {
        R.render(scene, cam);
        const px = new Uint32Array(gl.drawingBufferWidth * gl.drawingBufferHeight);
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px.buffer));
        return px;
      };
      try {
        const as = draw();
        t.stood.value.fill(0);
        return draw().reduce((n, px, i) => n + (px !== as[i]), 0);
      } finally {
        t.stood.value.splice(0, kept.length, ...kept);
        for (const [o, on] of was.reverse()) o.visible = on;
        wake(true);
      }
    },
    /* the landmarks of this town, where they are stood */
    landmarks: (slug) => W.marks.filter((m) => m.t === slug),
    /* the pubs and churches of this raised town that are there to stand in for their pins */
    locals: (slug) => W.locals.filter((m) => m.t === slug && m.mesh && !m.veiled && art.ready(m.pic)),
    /* where each building stands on the screen, foot and top */
    markSpots: () =>
      every.map((m) => ({
        id: m.id,
        t: m.t,
        link: m.link,
        at: pr(m.q[0], dive.clear ? 0 : markHeight(m), m.q[1]),
        top: crown(m.q, dive.clear ? 0 : markHeight(m), m.H * m.size * m.pop),
        true: m.p,
        /* and where that is on the land, and the point that it grows about */
        on: [...m.q],
        anchor: [...(m.anchor || m.q)],
        clearing: m.stand,
        veiled: !!m.veiled,
        pop: m.pop,
        /* how much taller for its width it is drawn right now than at rest, 1 when it is still: its squash and stretch */
        stretch: stretched(m),
        /* the middle of the front of a 3D shape, on the land, as it is drawn right now */
        front: m.solid?.on ? frontOf(m) : null,
        /* drawn as a 3D shape, turned so many degrees from facing south, and the box that it takes on the screen, [left, top, right, foot] */
        shape: m.solid?.on ? { heading: Math.round((m.solid.heading * 180) / Math.PI), box: boxed(shapeBox(m).map(([x, y, z]) => pr(x, heightOf(m.town) + y, z))) } : null,
        // For surveyed life-size landmarks, report the actual rendered model dimensions in metres.
        ...(m.lifeSize && m.solid?.on ? { metres: [m.solid.shape.wide * m.solid.mesh.scale.x, m.solid.shape.deep * m.solid.mesh.scale.z, m.solid.shape.high * m.solid.mesh.scale.y].map((v) => v / METRE) } : {}),
        bushes: bushSpots(m),
        seen: !!m.mesh?.visible && groups[m.town.i].visible,
      })),
    /* how things are, for tests */
    get state() {
      return {
        p: dive.p,
        slug: dive.slug,
        back: dive.back,
        clear: dive.clear,
        up: up?.slug || null,
        /* what the mouse is on */
        over: { town: hover, mark: one?.id || null },
        /* a place is open with the whole forest round it */
        wide: !!visit && !up,
        /* how much of each town is there, how high it stands, and how far apart its houses are at least: as they are painted on it from far off
           (`painted`), or as so many live ones */
        towns: W.towns.map((t) => ({ slug: t.slug, there: stands(t), y: heightOf(t), ...t.drawn })),
        /* the edge of a town's land on the screen: the raised one's, or every one's in the forest */
        land: (up ? [up] : W.towns).map((t) => t.poly.filter((_, i) => i % 3 === 0).map((p) => pr(p[0], heightOf(t), p[1]))),
        /* and the foot of its cut edge there */
        foot: (up ? [up] : W.towns).map((t) => t.poly.filter((_, i) => i % 3 === 0).map((p) => pr(p[0], heightOf(t) - DEPTH * lip.value.x, p[1]))),
        /* how many shadows at the feet of buildings the last frame drew */
        shadows,
        /* how far along the opening is, in seconds, or null once it is over or the reader has the camera */
        opening: opening ? growth.t : null,
        carriages: kit ? kit.fleet.running.map((c) => pr(c.x, c.y, c.z)) : [],
        /* what is over the lines: with `tall`, how high the highest roof of a train that runs is over the ground it runs on */
        overhead: kit && { ...kit.rails.overhead(), tall: Math.max(0, ...kit.fleet.running.map((c) => BED + (c.high * (CAR.H + 0.47)) / CAR.H)) },
        /* each carriage as it is drawn: from one end to the other (`a`, `b`), half its width (`r`) and its line */
        drawnTrains: kit ? kit.fleet.running.map((c) => ({ ...shownAs({ ...c, key: 0, y: c.y0 }, pr), line: lineOf(c.r) })) : [],
        buses: kit ? kit.buses.running.map((b) => pr(b.x, b.y, b.z)) : [],
        /* how much of each is there as it is drawn, from 0 to about 1 */
        busesUp: kit ? kit.buses.running.map((b) => b.long * 2) : [],
        /* the stations' platforms that stand as shapes (platforms.js): the two ends of each as drawn, on the screen */
        platforms: kit && (up || tale.on) ? kit.rails.platforms().map(({ id, ends, up: high }) => ({ id, ends: ends.map(([x, y]) => pr(x, (up ? heightOf(up) : 0) + BED + high, y)) })) : [],
        /* the raised town's bridges: the deck on the screen, and the track under it (bridges.js) */
        bridges:
          kit && up
            ? kit.rails.bridges(up).map(([name, how, x, y, high, deep]) => ({ name, how, deck: pr(x, heightOf(up) + BED + high, y), track: pr(x, heightOf(up) + BED - deep, y) }))
            : [],
        /* the key of the bus whose way ahead is shown, or null */
        picked: kit?.buses.picked ?? null,
        names: kit ? kit.label.placed : [],
        /* London's box on the screen, or null where it is not drawn (london.js) */
        london: london.box,
        /* where the Central line leaves the map for it, and a place back up the line (ends.js) */
        toLondon: toLondon(W)?.map((p) => pr(p[0], 0, p[1])) || null,
        /* how many borders between two towns have their line now (seams.js) */
        seams: kit ? kit.between.there : 0,
        /* where the lines leave the land, of the map or of a raised town: where each is gone, and where it is still whole */
        ends: leaving(W).map((e) => e.map((p) => pr(p[0], up ? heightOf(up) : 0, p[1]))),
        moving: moving(),
        fade,
        dist: view.dist,
        yaw: view.yaw,
        pitch: view.pitch,
        at: [view.x, view.z],
        /* how far off all of it is seen from, and the nearest a reader can come */
        room: [nearest0, room],
        away: strayed,
        /* the camera has gone down to one place in the raised town */
        visiting: !!visit,
        /* the way to it is in view and goes with the reader (`led`), as `leader` says, or a hand has taken the view (`free`) */
        led: !!told && !visit.free,
        guide: told ? leader.state : null,
        /* how much the forest's trees have given way (wayside.js), and pixels to a map unit against the town at rest */
        trees: woodsWay ? { thin: woodsWay.thin.value.x, times: up ? ppuNow() / restPpu(up) : null, grounds: [near, fore].filter((o) => o.at).map((o) => o.plans.split('|')[1] || '') } : null,
        /* "You": its foot, its bubble's box and its cone on the screen */
        you: api.you(),
        /* the signs of the herds that the homepage's search has found: { text, box } (story/story.js) */
        signs: tale.signs,
        /* how much of the ground in sight is painted from close to, 0 to 1 */
        closeShare: closeShare(),
        /* and by the one of what is looked at */
        finestShare: closeShare(fore),
        /* how often it has been painted on as the view moved */
        paintedOn: extensions,
        /* pixels of the finer painting of the ground in view to a map unit */
        near: near.at ? near.scale : 0,
        /* and of the one of what is looked at in it */
        nearest: fore.at ? fore.scale : 0,
        /* the streets in those two are as wide as with this many pixels to a map unit */
        nearRoads: near.at ? near.ppu : 0,
        nearestRoads: fore.at ? fore.ppu : 0,
        /* pictures that are on the graphics card */
        textures: R.info.memory.textures,
        /* and how often the one of the middle has been begun */
        middlePaintings: middles,
        /* the towns that have their real streets and houses, and how much of them there is */
        streets: W.towns.filter((t) => t.fine).map((t) => ({ slug: t.slug, there: t.near })),
        /* pixels to a map unit */
        ppu,
        /* a painting of the ground close to is being made just now: also under fingers that are held still, where `detailed` waits for them */
        painting: near.painting || fore.painting,
        /* what is in view is as fine as it is going to be */
        detailed: attended === eye && !finishing && !near.painting && !fore.painting,
        /* how much of the ground's sharp painting shows */
        sharp: up ? up.own?.share.value || 0 : land.sharp.share.value,
        herds: W.herds.filter((h) => !h.going).map((h) => h.serials.length),
        paddock: Boolean(paddock?.visible && paddock.parent?.visible),
        localCab: localCab?.group.visible && localCab.group.parent?.visible ? { at: cabState.at, cleaning: cabState.cleaning } : null,
      };
    },
    destroy() {
      down = true;
      nextOn?.clear();
      host.stage.querySelector('.places-next')?.remove();
      clearTimeout(readying);
      clearTimeout(releasing);
      clearTimeout(due);
      stopSoon();
      forget();
      clearTimeout(herdsDue);
      for (const [n, f] of hears) canvas.removeEventListener(n, f);
      finish(false);
      window.removeEventListener('online', close1.again);
      window.removeEventListener('online', cliffAgain);
      dive.dispose();
      clearTimeout(asking);
      tale.dispose();
      if (sheet) shut(sheet);
      const gone = new Set(paints);
      for (const t of [land.small, land.full, near.at && near.map.value, fore.at && fore.map.value, ...W.towns.map((o) => o.own?.full)]) if (t) gone.add(t);
      scene.traverse((o) => {
        if (o.geometry) gone.add(o.geometry);
        if (o.isInstancedMesh) gone.add(o);
        for (const m of [].concat(o.material || [])) {
          gone.add(m);
          for (const v of [m.map, m.emissiveMap, ...Object.values(m.uniforms || {}).map((u) => u.value)]) if (v?.isTexture) gone.add(v);
        }
        o.shadow?.dispose?.();
      });
      for (const v of gone) v.dispose();
    },
  };
  return api;
}
