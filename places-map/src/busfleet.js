/* The real buses, drawn: nothing unless there are live buses to show, and no line of any route until one is picked
   (map.js). The picked bus is larger, with a ring round it, and the way it has still to go is drawn bold along its streets.
   Each town has its own stretches of that line, which rise and sink with its land. */
import * as T from 'three';
import { FADE, ROUTES, ahead, arise, behind, busAt, busTargets, crossing, drive, fouled, kerbs, picking, railway, risen, shownAs, stand, steer, waiting, where } from './buses.js';
import { onDeck } from './bridges.js';
import { BED, RED, SLOPE } from './constants.js';
import { fading } from './ends.js';
import { clamp, cnv, lerp, texture } from './util.js';

/* length, width and height of a bus, in map units, before `big` (stature.js) */
const L = 1.9,
  WIDE = 0.72,
  H = 0.9;
/* more than the ten routes ever have out at once */
const MOST = 400;
const DAY = 0.42;
/* how much larger the picked bus is */
const PICKED = 1.4;
/* the line and a bus with a town in view (stature.js `line`, `train`), where the places that none waits at are worked out */
const SHOWN = 0.45;
const SIZES = [SHOWN, 0.12, 0.058].flatMap((slim) => [[slim, slim], [slim, slim * PICKED]]);
/* how much of one comes back in a second, off the railway */
const RETURNS = 1.5;
const FLAT = new T.Matrix4().set(1, SLOPE[0], 0, 0, 0, 0, 0, 0, 0, SLOPE[1], 1, 0, 0, 0, 0, 1);

/* a side, an end or the roof: red, with its windows */
function paint(kind, lit) {
  const c = cnv(256, 128);
  const g = c.getContext('2d');
  const fill = (x, y, w, h, f, r = 0) => {
    g.fillStyle = f;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fill();
  };
  fill(0, 0, 256, 128, lit ? '#000' : RED);
  const glass = lit ? '#f6d694' : '#182635';
  if (kind === 'side') {
    for (let x = 12; x < 240; x += 48) {
      fill(x, 16, 38, 32, glass, 6);
      fill(x, 68, 38, 32, glass, 6);
    }
  } else if (kind === 'end') {
    fill(24, 14, 208, 36, glass, 10);
    fill(24, 66, 208, 36, glass, 10);
  } else if (!lit) fill(20, 20, 216, 88, '#b51813', 18);
  return c;
}

export function busfleet({ scene, W, groups, aniso, night, heightOf }) {
  const faces = Object.fromEntries(
    ['side', 'end', 'roof'].map((kind) => [kind, new T.MeshPhongMaterial({ shininess: 50, specular: 0x50555c, map: texture(paint(kind), aniso), emissiveMap: texture(paint(kind, true), aniso) })]),
  );
  /* right, left, top, bottom, front, back */
  const body = new T.BoxGeometry(WIDE, H, L).translate(0, H / 2, 0);
  const cars = new T.InstancedMesh(body, [faces.side, faces.side, faces.roof, faces.roof, faces.end, faces.end], MOST);
  const shade = new T.InstancedMesh(body, new T.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.24, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), MOST);
  shade.renderOrder = 2;
  /* each fades as it crosses the edge of the land (buses.js) */
  const there = fading(MOST, [body], [...Object.values(faces), shade.material]);
  for (const m of [cars, shade]) {
    m.frustumCulled = m.visible = false;
    m.count = 0;
    scene.add(m);
  }

  /* the lines are ribbons, widened in the shader so that it keeps a few pixels from far off and a lane's width from near */
  const half = { value: 0.1 };
  const widened = (material, times) => {
    const halfWidth = { value: 0.1 };
    Object.assign(material, { side: T.DoubleSide, polygonOffset: true });
    material.onBeforeCompile = (s) => {
      s.uniforms.halfWidth = halfWidth;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float halfWidth;attribute vec2 side;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.xz+=side*halfWidth;');
    };
    material.userData.widen = () => (halfWidth.value = half.value * times);
    return material;
  };
  const offset = (material, by) => Object.assign(material, { polygonOffsetFactor: by, polygonOffsetUnits: by });
  /* the picked bus's way: red over a soft white, unlit, so that it reads on the land at night too */
  const soft = new T.Color(RED).lerp(new T.Color('#fff'), 0.85);
  const under = offset(widened(new T.MeshBasicMaterial({ color: soft }), 2.6), -6);
  const bold = offset(widened(new T.MeshBasicMaterial({ color: RED }), 1.5), -10);
  /* the triangles along these lines, each a list of [x, y] */
  function strip(lines) {
    const position = [];
    const side = [];
    const normal = [];
    for (const points of lines)
      for (let i = 1; i < points.length; i++) {
        const [ax, ay] = points[i - 1];
        const [bx, by] = points[i];
        const l = Math.hypot(bx - ax, by - ay);
        if (!l) continue;
        const [nx, ny] = [(by - ay) / l, (ax - bx) / l];
        /* a little past each end, so that the corners close */
        const [ex, ey] = [(bx - ax) / l, (by - ay) / l];
        const corner = (x, y, k, on) => {
          position.push(x, 0, y);
          side.push(nx * k + ex * on * 0.6, ny * k + ey * on * 0.6);
          normal.push(0, 1, 0);
        };
        corner(ax, ay, 1, -1);
        corner(bx, by, 1, 1);
        corner(ax, ay, -1, -1);
        corner(bx, by, 1, 1);
        corner(bx, by, -1, 1);
        corner(ax, ay, -1, -1);
      }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
    g.setAttribute('side', new T.Float32BufferAttribute(side, 2));
    return g;
  }
  const laid = (town, geometry, material, height) => {
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = mesh.visible = false;
    mesh.position.y = height;
    groups[town.i].add(mesh);
    return mesh;
  };
  const inTown = (ways, slug) => ways.filter((piece) => piece.town === slug).map((piece) => piece.points);
  const ways = W.towns.map((t) => {
    const g = new T.BufferGeometry();
    return [laid(t, g, under, 0.045), laid(t, g, bold, 0.055)];
  });
  const ring = new T.Mesh(new T.RingGeometry(1.5, 2.3, 48).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: soft, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12 }));
  ring.visible = false;
  scene.add(ring);
  /* the stop that was picked in the panel: { at: [x, y], town } */
  const post = new T.Mesh(ring.geometry, ring.material);
  post.visible = false;
  scene.add(post);
  let marked = null;
  let picked = null;
  /* what the way is drawn for now: it is made again as the bus goes on */
  let drawn = '';
  function chosen(bus) {
    const key = bus ? `${ROUTES.indexOf(bus.route)}:${Math.round(bus.d * 5)}` : '';
    if (key === drawn) return;
    drawn = key;
    const rest = bus ? ahead(bus.route, bus.d) : [];
    ways.forEach((pair, i) => {
      const g = strip(inTown(rest, W.towns[i].slug));
      pair[0].geometry.dispose();
      for (const mesh of pair) mesh.geometry = g;
      pair[0].userData.laid = g.attributes.position.count > 0;
    });
  }

  /* the drawn railway, which no bus is on but where a road crosses it: each keeps to its own side of it, and fades where its way crosses with no road drawn */
  const lines = W.routes.map((r) => r.up);
  const beside = kerbs(lines);
  const clear = railway(lines);
  /* where a bus at `road` drives, lying along [dx, dy] and reaching `side` to its side: its `kerb`, but on a road that is drawn over the line it is left on that road.
     `on`: how far it is on one */
  const kept = (road, dx, dy, wide, side, long, kerb, on) => {
    const off = (kerb || beside)(road, [dx, dy], wide, side, long);
    return on < 1 ? [road[0] + (off[0] - road[0]) * (1 - on), road[1] + (off[1] - road[1]) * (1 - on)] : road;
  };
  /* on the left of the road, as buses here drive */
  const left = ([x, y, dx, dy], out) => [x + dy * out, y - dx * out];
  const stretches = new WeakMap();
  /* how much of a bus `large` there is at `d` along its way, with a town in view, where it may wait: as if the arms of a level crossing were down, since they may come down while it stands */
  function shownAt(route, d, slim, large) {
    const p = where(route, d);
    if (!p) return 1;
    const [long, side] = [(L * large) / 2, (WIDE * large) / 2];
    const at = left(p, 0.5 * WIDE * slim * slim);
    const on = onDeck(at[0], at[1], slim, 0, undefined, 1);
    const [x, y] = kept(at, p[2], p[3], slim, side, long, null, on);
    return Math.max(onDeck(x, y, slim, 0, undefined, 1), clear(x, y, p[2], p[3], long, side, slim));
  }
  /* with a town in view and from close to, for the bus as it is and as it is picked, which is larger */
  function fouls(route) {
    if (!stretches.has(route)) stretches.set(route, fouled(route, (d) => Math.min(...SIZES.map(([slim, large]) => shownAt(route, d, slim, large)))));
    return stretches.get(route);
  }
  const goal = (bus) => waiting(bus, fouls(bus.route), calm());

  const fleet = new Map();
  const towns = new Map(W.towns.map((t) => [t.slug, t]));
  const shown = [];
  const at = new T.Matrix4();
  const lay = new T.Matrix4();
  const spin = new T.Quaternion();
  const spot = new T.Vector3();
  const size = new T.Vector3();
  const up = new T.Vector3(0, 1, 0);

  /* the app is told which bus is picked while there is one to see, or false (js/places-map.js) */
  let told = '';
  function tell() {
    const bus = fleet.get(picked);
    const key = bus ? picked : '';
    if (key === told) return;
    told = key;
    if (!bus) marked = null;
    const { line, way } = bus?.route || {};
    document.dispatchEvent(new CustomEvent('places-bus-pick', { detail: bus ? { line, way, id: key.slice(line.length + 1) } : false }));
  }

  let moved = false;
  /* how long they have been driven, in seconds */
  let clock = 0;
  /* the homepage's reader has stopped the movement */
  let halted = false;
  /* `grown`: how much of a bus is there, `stands(town)` how much of a town is, `big` how large it is, `wide` how wide a
     line is drawn (both stature.js), `ppu` how many pixels a map unit takes, `stations` the station buildings as they stand
     (`behind`, buses.js). `sees(x, y, z)`: is that in view (`sighted`, opening.js)? `bridge(x, y)`: how high a bus stands
     on a bridge there, or null under one (bridges.js). `kerb`: where a bus drives beside a railway (story/station.js), or null for where its road is beside the
     line. `deck(x, y)`: how far one there is on a road that is drawn over the line (`onDeck`, bridges.js) */
  function place(grown, stands, big, wide, ppu, stations, sees = () => true, bridge = () => 0, kerb = null, deck = () => 0) {
    half.value = clamp(1.2 / ppu, 0.03, 0.16);
    for (const m of [under, bold]) m.userData.widen();
    const whole = (i) => grown > 0.99 && stands(W.towns[i]) > 0.99;
    tell();
    chosen(fleet.get(picked));
    ways.forEach((pair, i) => pair.forEach((mesh) => (mesh.visible = !!pair[0].userData.laid && whole(i))));
    ring.visible = false;
    post.visible = !!marked && whole(towns.get(marked.town).i);
    if (post.visible) {
      post.position.set(marked.at[0], heightOf(towns.get(marked.town)) + BED * 0.5, marked.at[1]);
      post.scale.setScalar(big);
    }
    let n = 0;
    shown.length = 0;
    moved = false;
    /* a bus springs up as it comes into view, and again only once it has been out of it, or its town has gone */
    const still = calm();
    const come = [];
    for (const [key, bus] of fleet) {
      const found = crossing(bus.route, bus.d, L * big, (slug) => stands(towns.get(slug)));
      const p = found?.at;
      const town = p && towns.get(p[4]);
      const z = town ? grown * stands(town) : 0;
      const seen = z ? sees(p[0], heightOf(town), p[1]) : false;
      if (seen === false) bus.age = null;
      else if (seen && bus.age === null) {
        if (halted) bus.age = Infinity;
        else come.push(bus);
      }
      if (!z || n === MOST) continue;
      /* one in view that is not where it was drawn last */
      if (seen && (bus.fading !== undefined || !(Math.abs(bus.d - bus.drawn) < 1e-4))) moved = true;
      bus.drawn = bus.d;
      const [x, y, dx, dy] = p;
      const out = 0.5 * WIDE * big * wide;
      const large = z * big * (key === picked ? PICKED : 1);
      /* one that is fading shrinks away where it is going */
      const shrunk = large * (still ? 1 : risen(bus)) * (bus.fading === undefined ? 1 : bus.fading / FADE);
      let road = left(p, out);
      /* how far it reaches from its middle, one way and the one square to it: it lies along [dx, dy] */
      const reach = ([u, v]) => ((Math.abs(dx * u + dy * v) * L + Math.abs(dy * u - dx * v) * WIDE) * large) / 2;
      for (const station of stations) road = behind(road, station, [reach(station.off), reach([-station.off[1], station.off[0]])]);
      const [side, long] = [(WIDE * large) / 2, (L * large) / 2];
      const on = deck(road[0], road[1]);
      road = kept(road, dx, dy, wide, side, long, kerb, on);
      /* none of it on the rails: it is there again as it comes off them, or onto a road's deck */
      const off = Math.max(deck(road[0], road[1]), clear(road[0], road[1], dx, dy, long, side, wide));
      /* It is gone at once, but comes back only so fast, as its box turns at a corner of its way */
      bus.shows = halted || still ? off : Math.min(off, (bus.shows ?? 1) + RETURNS * (clock - (bus.showed ?? clock)));
      bus.showed = clock;
      if (bus.shows < off) moved = true;
      const high = bridge(road[0], road[1]);
      spot.set(road[0], heightOf(town) + BED * (high ? 1.1 : 0.5) + (high || 0), road[1]);
      spin.setFromAxisAngle(up, Math.atan2(dx, dy));
      at.compose(spot, spin, size.setScalar(high === null ? 0 : shrunk));
      if (key === picked) {
        ring.visible = true;
        ring.position.copy(spot);
        ring.scale.setScalar(shrunk);
      }
      there.setX(n, found.there * bus.shows);
      cars.setMatrixAt(n, at);
      at.setPosition(0, 0, 0);
      lay.multiplyMatrices(FLAT, at).setPosition(spot.x, spot.y - 0.02, spot.z);
      shade.setMatrixAt(n, lay);
      shown.push({ key, x: spot.x, y: spot.y, z: spot.z, dx, dz: dy, long: (L * shrunk) / 2, wide: (WIDE * shrunk) / 2, high: H * shrunk, middle: (H * shrunk) / 2, there: found.there * bus.shows, clear: bus.shows });
      n++;
    }
    arise(come);
    there.needsUpdate = true;
    for (const m of [cars, shade]) {
      m.count = n;
      m.visible = n > 0;
      m.instanceMatrix.needsUpdate = true;
    }
  }

  const calm = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return {
    /* a picked bus that TfL drops is picked until it has faded. With reduced motion nothing drives the buses (map.js), and
       a dropped one goes at once */
    steer(list) {
      steer(fleet, busTargets(list), goal);
      if (calm()) for (const [key, bus] of fleet) if (bus.fading) fleet.delete(key);
      if (!fleet.has(picked)) picked = null;
      tell();
    },
    /* `stopped`: they stand still, whole (`stand`, buses.js) */
    drive(dt, stopped = false) {
      clock += dt;
      halted = stopped;
      if (halted) stand(fleet);
      else drive(fleet, dt, goal);
      if (!fleet.has(picked)) picked = null;
      tell();
    },
    place,
    /* [x, y] where the bus `key` is on its way, or null where there is none, or it is off the land */
    spot: (key) => {
      const bus = fleet.get(key);
      return (bus && where(bus.route, bus.d)?.slice(0, 2)) || null;
    },
    /* how far along its way the bus `key` is, or undefined where there is no such bus */
    reached: (key) => fleet.get(key)?.d,
    /* the bus a point of the screen is on (`busAt`, buses.js), or null; `screen(x, y, z)` is where a point of the scene is */
    at: (x, y, reach, slack, screen) => busAt(shown.filter((b) => b.there > 0.2).map((b) => shownAs(b, screen)), x, y, reach, slack),
    /* a tap on the bus `key`, or on none (null) */
    pick(key) {
      marked = null;
      picked = picking(picked, key);
      tell();
    },
    /* picks the bus `key` as a tap would, never letting it go. False where there is no such bus */
    take(key) {
      if (!fleet.has(key)) return false;
      picked = key;
      tell();
      return true;
    },
    /* rings a stop of the picked bus's way, until another is, a tap picks or drops a bus, or the panel is closed; null: none */
    mark(at, town) {
      marked = at && { at, town };
    },
    get picked() {
      return picked;
    },
    /* the windows shine at night, as the trains' do (trains.js) */
    light() {
      const n = night.value;
      for (const m of Object.values(faces)) m.emissive.setRGB(lerp(DAY * 0.3, 1.1, n), lerp(DAY * 0.3, 1, n), lerp(DAY * 0.3, 0.72, n));
    },
    get running() {
      return shown;
    },
    /* whether a bus in view had moved, by the last time they were placed */
    get moved() {
      return moved;
    },
    textures: Object.values(faces).flatMap((m) => [m.map, m.emissiveMap]),
  };
}
