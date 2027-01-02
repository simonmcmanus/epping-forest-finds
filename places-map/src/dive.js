/* The way from the 3D map into the app's own map, and back.
   In: the town gives a last little push up and falls, and what stands on it sinks into the ground where it stood, while the
   camera sets off at once to look straight down at the same bearing, exactly over what the app's own camera shows. The
   painted streets, woods and water lie where the app's map has them, so then the one melts into the other everywhere at
   once: the map's lines come up on the paint first, and after them its tones. From then on this canvas is clear glass over
   the app's map. The pins are not part of that picture: the app puts them on it as the paint goes (`melted`). It follows one
   number, p, and a way in that is turned round halfway goes back along it.
   Out: the land lies under the app's map from the first frame, and is what is seen round its picture as the camera pulls
   away. The picture melts as everything bounces up through it (`out`; map.js has the bouncing). Up into one town (`rise`) that
   is one quick leap: the camera sets off at full speed, and the picture has gone before it is seen as a sheet in open country. */
import * as T from 'three';
import { KX, clamp, cnv, ease, lerp, smooth, xy } from './util.js';

/* the whole move takes IN seconds, or OUT on the way back */
const IN = 0.67;
const OUT = 0.76;
/* On the way in the town has landed by DROP, after a push up by some of its height (KICK), and what stands on it has sunk during SINK. The camera
   slows down all the way (GLIDE). The lines of the app's map come up during LINES, and all of it during TONES */
const DROP = 0.3;
const KICK = 3;
const SINK = [0.03, 0.32];
const GLIDE = 3.4;
const LINES = [0.3, 0.62];
const TONES = [0.42, 0.88];
/* its picture covers only what the app's camera will show: none of it is seen while the view is this many times as wide as that, and all of it from */
const COVER = [1.22, 1.06];
/* up into one town: how long it takes, how hard the camera brakes, by when it has leaned down, and the picture of the app's map goes between
   these: how many times as much is in view as it covers */
const RISE = 0.58;
const LEAP = 2.8;
const LEANT = 0.5;
const COVERS = [1.05, 1.9];
/* on the way out the picture of the app's map is all there until MELT and gone by GONE, and its softened edge is this much of it */
const MELT = 0.06;
const GONE = 0.5;
const SOFT = 0.07;
/* the longest it waits for the app to paint its map at the new place, in seconds */
const PATIENCE = 0.7;
/* no more than one copy of the app's map in this many ms */
const COPY_EVERY = 200;

// A route should travel over the ground, not through the raised town. The endpoints are
// ordinary camera poses measured from world y=0; interpolate their view of the local
// ground plane, then put the camera above the very same height as the rendered land.
const under = (v, height) => ({ x: v.x + Math.sin(v.yaw) * height / Math.tan(v.pitch), z: v.z + Math.cos(v.yaw) * height / Math.tan(v.pitch), far: Math.max(0.001, v.dist - height / Math.sin(v.pitch)) });
export function routeTrajectory(start, goal, startHigh, goalHigh, progress) {
  const e = smooth(0, 1, progress);
  const a = under(start, startHigh), b = under(goal, goalHigh);
  const far = a.far * Math.pow(b.far / a.far, e);
  const w = b.far < a.far ? 1 - ((1 - e) * far) / a.far : e * far / b.far;
  const yawGoal = goal.yaw + Math.round((start.yaw - goal.yaw) / (2 * Math.PI)) * 2 * Math.PI;
  const yaw = lerp(start.yaw, yawGoal, e), pitch = lerp(start.pitch, goal.pitch, e);
  const high = lerp(startHigh, goalHigh, e), by = high / Math.tan(pitch);
  return { pose: { x: lerp(a.x, b.x, w) - Math.sin(yaw) * by, z: lerp(a.z, b.z, w) - Math.cos(yaw) * by, dist: far + high / Math.sin(pitch), yaw, pitch, free: lerp(start.free, goal.free, e) }, high, far };
}
// Exact projection and inverse on the currently visible ground plane. A route's
// off-centre destination can otherwise move in the wrong direction as the pitch,
// distance and panel's optical centre all change together.
export function routePoint(v, high, point, focal, offset, { w, h }) {
  const [sp, cp] = [Math.sin(v.pitch), Math.cos(v.pitch)], [sy, cy] = [Math.sin(v.yaw), Math.cos(v.yaw)];
  const dx = point[0] - v.x - sy * cp * v.dist, dy = high - sp * v.dist, dz = point[1] - v.z - cy * cp * v.dist;
  const depth = -sy * cp * dx - sp * dy - cy * cp * dz;
  if (!(depth > 0)) return null;
  return [w / 2 - offset.x + focal * (dx * cy - dz * sy) / depth, h / 2 - offset.y - focal * (-sy * sp * dx + cp * dy - cy * sp * dz) / depth];
}
export function routeAnchorPose(v, high, point, pixel, focal, offset, { w, h }) {
  const [sp, cp] = [Math.sin(v.pitch), Math.cos(v.pitch)], [sy, cy] = [Math.sin(v.yaw), Math.cos(v.yaw)];
  const across = (pixel[0] + offset.x - w / 2) / focal, tall = -(pixel[1] + offset.y - h / 2) / focal;
  const down = tall * cp - sp;
  if (!(down < -0.001) || high >= sp * v.dist) return v; // a ray above the ground/horizon
  const far = (high - sp * v.dist) / down, deep = -tall * sp - cp;
  const x = v.x + sy * cp * v.dist + (across * cy + deep * sy) * far;
  const z = v.z + cy * cp * v.dist + (deep * cy - across * sy) * far;
  return { ...v, x: v.x + point[0] - x, z: v.z + point[1] - z };
}
// More ground needs a little more time. Short moves still finish in the familiar time.
export function routeTravelTime(start, goal, startHigh, goalHigh) {
  const a = under(start, startHigh), b = under(goal, goalHigh);
  return clamp(0.64 + 0.20 * Math.abs(Math.log(b.far / a.far)), 0.76, 1.28);
}

/* the app's world is longitude across and mercator degrees down */
const latitude = (y) => (Math.atan(Math.exp((-y * Math.PI) / 180)) * 360) / Math.PI - 90;

export function dives({ scene, R, cam, view, size, host, calm, homeward, landed, left, groundHeight, homeHeight }) {
  const { mapCanvas } = host;
  const standardFov = cam.fov;
  /* where the app's camera is, as ours: looking straight down, k pixels to a map unit */
  function above(v, yaw = v.yaw || 0) {
    const { w, h } = size();
    const k = v.scale / (KX * 1000);
    const c = xy((w / 2 - v.tx) / v.scale, latitude((h / 2 - v.ty) / v.scale));
    return { k, yaw, pitch: v.pitch || Math.PI / 2, dist: (v.optical?.focal || h / (2 * Math.tan((standardFov * Math.PI) / 360))) / k, x: c[0], z: c[1], free: 0, optical: v.optical || null };
  }

  /* ---------- the app's map as a sheet on the ground ---------- */
  const map = new T.CanvasTexture(cnv(1, 1));
  map.colorSpace = T.SRGBColorSpace;
  const u = {
    map: { value: map },
    lines: { value: 0 },
    tones: { value: 0 },
    edge: { value: 0 },
    small: { value: 0 },
    thin: { value: 2 },
    soft: { value: SOFT },
  };
  const sheet = new T.Mesh(
    new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new T.ShaderMaterial({
      uniforms: u,
      depthTest: false,
      depthWrite: false,
      blending: T.CustomBlending,
      blendSrcAlpha: T.ZeroFactor,
      blendDstAlpha: T.OneFactor,
      /* three times the size of the picture, so its softened edge runs on into open country */
      vertexShader: `uniform sampler2D map;varying vec2 u;flat out vec3 tone;
        void main(){
          /* the colour the picture's edge runs on into: the average round its rim */
          tone=vec3(0.);for(int i=0;i<12;i++){float k=(float(i)+.5)/12.;
            tone+=texture2D(map,vec2(k,.06)).rgb+texture2D(map,vec2(k,.94)).rgb+texture2D(map,vec2(.06,k)).rgb+texture2D(map,vec2(.94,k)).rgb;}
          tone/=48.;
          u=(uv-.5)*3.+.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      /* A line (a road, the edge of water or of the town) is what differs from the map just round it, which a small copy of the picture tells. The
         mixing is by the eye, not by light: this canvas is mixed as its colours are written */
      fragmentShader: `uniform sampler2D map;uniform float lines,tones,edge,small,soft,thin;flat in vec3 tone;varying vec2 u;
        void main(){
          vec2 q=clamp(u,.0005,.9995);
          vec3 c=texture2D(map,q).rgb;
          vec3 near=textureLod(map,q,thin).rgb;
          vec2 e=smoothstep(vec2(0.),vec2(soft),u)*smoothstep(vec2(0.),vec2(soft),1.-u);
          float line=smoothstep(.015,.1,length(sqrt(c)-sqrt(near)))*e.x*e.y;
          float a=mix(tones,max(lines,tones),line)*mix(1.,e.x*e.y,small);
          if(a<.003)discard;
          gl_FragColor=vec4(mix(tone,c,mix(1.,e.x*e.y,edge)),a);
          #include <colorspace_fragment>
        }`,
    }),
  );
  sheet.renderOrder = 1;
  sheet.frustumCulled = false;
  sheet.visible = false;
  scene.add(sheet);

  /* `drawn` is where the app's camera was when it painted what mapCanvas holds now, `held` what our copy of it shows */
  let drawn = null;
  let held = null;
  let copied = 0;
  let small = null;
  const here = () => ({ ...host.viewport() });
  const same = (a, b) => !!a && !!b && a.scale === b.scale && a.tx === b.tx && a.ty === b.ty && (a.yaw || 0) === (b.yaw || 0);
  let shape = '';
  /* no finer than this map is drawn itself: a phone's own canvas can have twice as many pixels as that */
  function copy() {
    if (!mapCanvas.width || !mapCanvas.height) return;
    const { w, dpr } = size();
    const z = (w * dpr) / mapCanvas.width;
    if (z < 0.9) {
      small ||= document.createElement('canvas');
      const [a, b] = [Math.round(mapCanvas.width * z), Math.round(mapCanvas.height * z)];
      if (small.width !== a || small.height !== b) Object.assign(small, { width: a, height: b });
      small.getContext('2d', { alpha: false }).drawImage(mapCanvas, 0, 0, a, b);
    }
    map.image = z < 0.9 ? small : mapCanvas;
    const now = `${map.image.width}x${map.image.height}`;
    if (now !== shape) {
      map.dispose();
      shape = now;
    }
    map.needsUpdate = true;
    R.initTexture(map);
    /* a line is no wider than about four pixels of the page */
    u.thin.value = Math.log2((4 * map.image.width) / w);
    held = drawn || here();
    copied = performance.now();
  }
  /* `lines` and `tones`: how much of its lines, and of all of it, is there. `small`, 0 to 1: the picture only covers its own piece of the ground, and
     does not run on past its edges */
  function lay(at, { lines, tones, edge = 0, small: s = 0, soft = SOFT }) {
    const { w, h } = size();
    const c = above(at);
    sheet.visible = Math.max(lines, tones) > 0;
    sheet.position.set(c.x, 0, c.z);
    sheet.rotation.y = c.yaw;
    sheet.scale.set((w / c.k) * 3, 1, (h / c.k) * 3);
    u.lines.value = lines;
    u.tones.value = tones;
    u.edge.value = edge;
    u.small.value = s;
    u.soft.value = Math.max(soft, 0.002);
  }

  /* ---------- the move ---------- */
  let going = null;
  let routeGround = null, routeAnchor = null;
  /* `mark` is the building whose page is opening */
  function go({ slug, mark = null, gentle = false, anchor = null }) {
    const start = { ...view }, high = gentle ? groundHeight(slug) : 0;
    going = { slug, mark, p: 0, dir: 1, start, ready: same(drawn, here()), asked: performance.now(), gentle, high, first: gentle, anchor };
    if (gentle) going.duration = routeTravelTime(start, above(here()), high, 0);
    /* the app has just painted where this goes: take it now, before anything moves */
    if (going.ready) copy();
  }
  /* straight onto the app's map, with no move */
  function stand(slug) {
    going = { slug, mark: null, p: 1, dir: 1, start: { ...view }, ready: true };
    sheet.visible = false;
  }
  /* back up: `start` is where the camera ends. `rise`: into one town, from the app's map whatever that shows */
  function home(rise = false, gentle = false) {
    if (!going || going.dir < 0) return;
    const half = going.p < 1;
    if (!half) copy();
    going.dir = -1;
    going.out = !half;
    going.rise = rise && !half;
    going.speed = half ? 1.3 : going.rise ? OUT / RISE : 1;
    going.back = above(held || drawn || here());
    if (!half) {
      going.start = homeward();
      going.gentle ||= gentle;
      if (going.gentle) Object.assign(going, { high: homeHeight(), first: true, speed: 1, duration: routeTravelTime(going.start, going.back, homeHeight(), 0) });
    }
    /* turned round on the way into the app's map: it still ends where the map rests, so where it goes back to shifts there as it goes */
    else going.shift = { from: going.start, to: homeward(), p: going.p, highFrom: going.high, highTo: homeHeight() };
    if (calm()) going.p = 0;
  }
  /* changed their mind on the way back: in again from here. From the way out that is a new move, from where the camera has
     got to, and what is left of the picture stays */
  function turn() {
    if (going.out) {
      Object.assign(going, { start: { ...view }, p: 0, out: false, left: u.tones.value, anchor: null });
      if (going.gentle) Object.assign(going, { high: groundHeight(going.slug), duration: routeTravelTime(view, above(here()), groundHeight(going.slug), 0), first: true });
    }
    Object.assign(going, { dir: 1, ready: true, speed: 1, shift: null });
  }
  function stop({ landed = false } = {}) {
    if (!landed) routeGround = null;
    routeAnchor = null;
    going = null;
    sheet.visible = false;
  }

  function step(dt) {
    routeGround = routeAnchor = null;
    if (!going) return;
    const o = going;
    if (!o.ready && o.dir > 0 && (same(drawn, here()) || performance.now() - o.asked > PATIENCE * 1000)) {
      copy();
      o.ready = true;
    }
    const landing = o.p < 1;
    if (o.now) Object.assign(o, { p: 1, now: false });
    else if (calm()) o.p = o.dir > 0 && o.ready ? 1 : 0;
    else if (o.first) o.first = false;
    else {
      o.p = clamp(o.p + (o.dir * dt * (o.speed || 1)) / (o.gentle ? o.duration : o.dir > 0 ? IN : OUT), 0, 1);
      if (o.dir > 0 && !o.ready) o.p = Math.min(o.p, LINES[0]);
    }
    if (o.shift) {
      const { from, to, p, highFrom, highTo } = o.shift;
      const f = o.p / p;
      /* the shortest way round from however far it had been turned */
      const turns = Math.round((from.yaw - to.yaw) / (2 * Math.PI)) * 2 * Math.PI;
      o.start = { ...to };
      for (const k of ['x', 'z', 'dist', 'yaw', 'pitch', 'free']) o.start[k] = lerp(k === 'yaw' ? to[k] + turns : to[k], from[k], f);
      if (o.gentle) o.high = lerp(highTo, highFrom, f);
    }
    if (o.dir < 0 && o.p <= 0) {
      Object.assign(view, o.start);
      if (o.gentle) routeGround = { slug: o.slug, high: o.high };
      stop({ landed: true });
      left();
      return;
    }
    const goal = o.dir > 0 ? above(host.viewport()) : o.back;
    if (o.dir > 0 && o.p >= 1) {
      Object.assign(view, goal);
      if (o.gentle) routeGround = { slug: o.slug, high: 0 };
      sheet.visible = false;
      if (landing) landed(o);
      return;
    }
    /* the app moved its map since (a panel changed size): show that, but not while the town is falling */
    if (o.dir > 0 && o.p > DROP && !same(held, drawn) && same(drawn, here()) && performance.now() - copied > COPY_EVERY) copy();
    const { p, start } = o;
    const yaw = goal.yaw + Math.round((start.yaw - goal.yaw) / (2 * Math.PI)) * 2 * Math.PI;
    /* either way it sets off at once, and comes to rest softly */
    const e = o.rise ? 1 - smooth(0, 0.12, 1 - p) * (1 - Math.pow(p, LEAP)) : o.out ? 1 - ease(1 - p) : smooth(0, 0.1, p) * (1 - Math.pow(1 - p, GLIDE));
    const t = o.out ? 1 - smooth(0, o.rise ? LEANT : 0.9, 1 - p) : e;
    view.dist = start.dist * Math.pow(goal.dist / start.dist, e);
    view.x = lerp(start.x, goal.x, e);
    view.z = lerp(start.z, goal.z, e);
    view.free = lerp(start.free, goal.free, e);
    view.yaw = lerp(start.yaw, yaw, t);
    view.pitch = lerp(start.pitch, goal.pitch, t);
    if (o.gentle) {
      const { pose, high } = routeTrajectory(start, goal, o.high, 0, p);
      Object.assign(view, pose);
      routeGround = { slug: o.slug, high };
      if (o.anchor) routeAnchor = { ...o.anchor, goal, goalHigh: 0, progress: smooth(0, 1, p), lens: goal.optical };
    }
    if (!held) return;
    if (o.out) {
      const { w, h } = size();
      const beside = Math.max(Math.abs(view.x - goal.x) / w, Math.abs(view.z - goal.z) / h) * goal.k;
      const op = (1 - smooth(MELT, GONE, 1 - p)) * (o.rise ? 1 - smooth(...COVERS, view.dist / goal.dist + 2 * beside) : 1);
      lay(held, { lines: op, tones: op, small: 1, soft: SOFT * smooth(0, 0.12, 1 - p) });
      return;
    }
    /* how many times as much is seen as the picture shows. Its edges run on into the country round it for as long as they are in view */
    const wide = view.dist / goal.dist + Math.max(0, goal.pitch - view.pitch) * 0.5;
    const cover = 1 - smooth(COVER[1], COVER[0], wide);
    /* what was left of the picture when it was turned round */
    const rest = (o.left || 0) * (1 - smooth(0, LINES[1], p));
    lay(held, {
      lines: Math.max(rest, smooth(...LINES, p) * cover),
      tones: Math.max(rest, smooth(...TONES, p) * cover),
      small: rest > 0 ? 1 - smooth(...LINES, p) : 0,
      edge: 1,
      soft: SOFT * smooth(1, 1.03, wide),
    });
  }

  return {
    go,
    stand,
    home,
    turn,
    stop,
    /* the reader's hand is on the app's map: it is there with the next frame */
    land() {
      if (going?.dir > 0) going.now = true;
    },
    /* the picture of the app's map, whose shader is made before it is needed */
    sheet,
    /* how much of the app's map has come up through the paint */
    get melted() {
      return !going || going.dir < 0 ? 0 : going.p >= 1 ? 1 : u.tones.value;
    },
    /* get the way back over with: something else is waiting to start */
    hurry() {
      if (going) going.speed = 2.6;
    },
    /* over the app's map: the place opened from a town page, or another town's page */
    focus(change) {
      if (going) Object.assign(going, change);
    },
    step,
    above,
    /* the app has painted: the copy on the ground is out of date */
    painted() {
      drawn = here();
    },
    dispose() {
      if (small) small.width = small.height = 0;
      map.dispose();
    },
    get on() {
      return !!going;
    },
    get routeGround() { return routeGround; },
    get routeAnchor() { return routeAnchor; },
    get slug() {
      return going?.slug || null;
    },
    get mark() {
      return going?.mark || null;
    },
    /* landed on the app's map, with nothing of ours in the way */
    get clear() {
      return !!going && going.dir > 0 && going.p >= 1;
    },
    get back() {
      return !!going && going.dir < 0;
    },
    /* on the way back up: the view it ends in, and how many seconds away that is */
    get ends() {
      return going && going.dir < 0 ? { view: going.shift?.to || going.start, left: (going.p * OUT) / (going.speed || 1) } : null;
    },
    /* on the way out: from 0 over the app's map to 1, and otherwise null */
    get out() {
      return going?.out ? 1 - going.p : null;
    },
    get p() {
      return going ? going.p : 0;
    },
    /* the app's map is not over it yet, or any more */
    get bare() {
      return !going || (going.out ? 1 - going.p > GONE : going.p < LINES[0]);
    },
    /* how much of the town's height is left as it falls: more than all of it at first */
    get fall() {
      const v = clamp(this.p / DROP, 0, 1);
      return 1 + v * v * (KICK - (KICK + 1) * v);
    },
    /* how far things have moved to where they stand on the app's map */
    get settled() {
      return going?.out ? 1 - smooth(0, 0.6, 1 - going.p) : smooth(0, 0.84, this.p);
    },
    /* how far everything that is only in the 3D view has gone, or has still to come */
    get gone() {
      return going?.out ? 1 - smooth(0, 0.3, 1 - going.p) : smooth(...SINK, this.p);
    },
    /* how much of the town's own things is left */
    get remains() {
      return !going ? 1 : going.out ? 0 : 1 - smooth(...SINK, going.p);
    },
    /* the app's pixels to a map unit, now or where this move is going */
    get k() {
      return (going && going.dir < 0 && going.back ? going.back : above(host.viewport())).k;
    },
  };
}
