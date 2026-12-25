/* The way from the forest into the app's own map, and back.
   The land springs up under the tap, then drops. As it lands the app's map bursts out from that spot, laid flat on the
   ground, while the camera rises to look straight down with north at the top, exactly over what the app's own camera
   shows. From then on this canvas is clear glass over the app's map. All of it follows one number, p, both ways. */
import * as T from 'three';
import { KX, clamp, lerp, smooth, xy } from './util.js';

/* the hop lasts until HOP and the town has landed by DROP; the whole move takes IN seconds, or OUT on the way back */
const HOP = 0.27;
const DROP = 0.43;
const IN = 1;
const OUT = 0.8;
/* the longest the hop waits for the app to paint its map at the new place */
const PATIENCE = 0.7;
/* no more than one copy of the app's map in this many ms */
const COPY_EVERY = 200;

/* the app's world is longitude across and mercator degrees down */
const latitude = (y) => (Math.atan(Math.exp((-y * Math.PI) / 180)) * 360) / Math.PI - 90;

export function dives({ scene, R, cam, view, size, host, calm, homeward, landed, left }) {
  const { mapCanvas } = host;
  /* where the app's camera is, as ours: looking straight down, k pixels to a map unit */
  function above(v, yaw = 0) {
    const { w, h } = size();
    const k = v.scale / (KX * 1000);
    const c = xy((w / 2 - v.tx) / v.scale, latitude((h / 2 - v.ty) / v.scale));
    return { k, yaw, pitch: Math.PI / 2, dist: h / (2 * k * Math.tan((cam.fov * Math.PI) / 360)), x: c[0], z: c[1], free: 0 };
  }

  /* ---------- the app's map as a sheet on the ground ---------- */
  const map = new T.CanvasTexture(mapCanvas);
  map.colorSpace = T.SRGBColorSpace;
  map.generateMipmaps = false;
  map.minFilter = T.LinearFilter;
  const u = {
    map: { value: map },
    op: { value: 0 },
    reach: { value: 1e6 },
    from: { value: new T.Vector2() },
    edge: { value: 0 },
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
      vertexShader: `uniform sampler2D map;varying vec2 u,g;flat out vec3 tone;
        void main(){
          /* the colour the picture's edge runs on into: the average round its rim */
          tone=vec3(0.);for(int i=0;i<12;i++){float k=(float(i)+.5)/12.;
            tone+=texture2D(map,vec2(k,.06)).rgb+texture2D(map,vec2(k,.94)).rgb+texture2D(map,vec2(.06,k)).rgb+texture2D(map,vec2(.94,k)).rgb;}
          tone/=48.;
          u=(uv-.5)*3.+.5;vec4 q=modelMatrix*vec4(position,1.);g=q.xz;gl_Position=projectionMatrix*viewMatrix*q;}`,
      fragmentShader: `uniform sampler2D map;uniform float op,reach,edge;uniform vec2 from;flat in vec3 tone;varying vec2 u,g;
        void main(){
          vec4 c=texture2D(map,clamp(u,.0005,.9995));
          vec2 e=smoothstep(vec2(0.),vec2(.07),u)*smoothstep(vec2(0.),vec2(.07),1.-u);
          float a=op*(1.-smoothstep(reach*.88,reach,distance(g,from)));
          if(a<.003)discard;
          gl_FragColor=vec4(mix(tone,c.rgb,mix(1.,e.x*e.y,edge)),a);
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
  const same = (a, b) => !!a && !!b && a.scale === b.scale && a.tx === b.tx && a.ty === b.ty;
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
    held = drawn || here();
    copied = performance.now();
  }
  function lay(at, { op, reach, edge, from }) {
    const { w, h } = size();
    const c = above(at);
    sheet.visible = op > 0;
    sheet.position.set(c.x, 0, c.z);
    sheet.scale.set((w / c.k) * 3, 1, (h / c.k) * 3);
    u.op.value = op;
    u.reach.value = reach;
    u.edge.value = edge;
    if (from) u.from.value.set(...from);
  }

  /* ---------- the move ---------- */
  let going = null;
  function go({ slug, from }) {
    going = { slug, mark: null, p: 0, dir: 1, start: { ...view }, from, age: 0, ready: same(drawn, here()), asked: performance.now() };
    /* the app has just painted the town: take it now, before anything moves */
    if (going.ready) copy();
  }
  /* straight onto a town page, with no move */
  function stand(slug) {
    going = { slug, mark: null, p: 1, dir: 1, age: 0, start: { ...view }, from: [0, 0], ready: true };
    sheet.visible = false;
  }
  function home() {
    if (!going || going.dir < 0) return;
    const half = going.p < 1;
    if (!half) copy();
    going.dir = -1;
    going.speed = 1;
    going.back = above(held || drawn || here());
    if (!half) going.start = homeward();
    if (calm()) going.p = 0;
  }
  /* changed their mind on the way back: carry on in again from here */
  function turn() {
    Object.assign(going, { dir: 1, ready: true, age: 9 });
  }
  function stop() {
    going = null;
    sheet.visible = false;
  }

  function step(dt) {
    if (!going) return;
    const o = going;
    o.age += dt;
    if (!o.ready && o.dir > 0 && (same(drawn, here()) || performance.now() - o.asked > PATIENCE * 1000)) {
      copy();
      o.ready = true;
    }
    const landing = o.p < 1;
    if (calm()) o.p = o.dir > 0 && o.ready ? 1 : 0;
    else {
      o.p = clamp(o.p + (o.dir * dt * (o.speed || 1)) / (o.dir > 0 ? IN : OUT), 0, 1);
      if (o.dir > 0 && !o.ready) o.p = Math.min(o.p, HOP - 0.02);
    }
    if (o.dir < 0 && o.p <= 0) {
      Object.assign(view, o.start);
      stop();
      left();
      return;
    }
    const goal = o.dir > 0 ? above(host.viewport()) : o.back;
    if (o.dir > 0 && o.p >= 1) {
      Object.assign(view, goal);
      sheet.visible = false;
      if (landing) landed(o);
      return;
    }
    /* the app moved its map since (a panel changed size): show that, but not while the town is falling */
    if (o.dir > 0 && o.p > DROP && !same(held, drawn) && same(drawn, here()) && performance.now() - copied > COPY_EVERY) copy();
    const { p, start } = o;
    const yaw = Math.round(start.yaw / (2 * Math.PI)) * 2 * Math.PI;
    const e = smooth(0.08, 0.96, p);
    const t = smooth(0.16, 0.9, p);
    view.dist = start.dist * Math.pow(goal.dist / start.dist, e);
    view.x = lerp(start.x, goal.x, e);
    view.z = lerp(start.z, goal.z, e);
    view.free = 1 - e;
    view.yaw = lerp(start.yaw, yaw, t);
    view.pitch = lerp(start.pitch, goal.pitch, t);
    if (!held) return;
    const { w, h } = size();
    const far = (Math.max(w, h) / goal.k) * 1.9;
    lay(held, {
      op: smooth(DROP - 0.08, DROP, p),
      reach: far * Math.pow(smooth(DROP - 0.08, 0.92, p), 1.6),
      edge: 1 - smooth(0.86, 1, p),
      from: o.from,
    });
  }

  return {
    go,
    stand,
    home,
    turn,
    stop,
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
    copy() {
      copy();
      return held;
    },
    lay,
    /* the app has painted: the copy on the ground is out of date */
    painted() {
      drawn = here();
    },
    hide() {
      sheet.visible = false;
    },
    dispose() {
      if (small) small.width = small.height = 0;
      map.dispose();
    },
    get on() {
      return !!going;
    },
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
    get p() {
      return going ? going.p : 0;
    },
    get age() {
      return going ? going.age : 0;
    },
    /* the town is still standing whole: up to here a move can be dropped without anything jumping */
    get whole() {
      return !going || going.p <= HOP;
    },
    /* the hop at the start */
    get up() {
      return !!going && going.dir > 0 && !calm() && going.p < HOP;
    },
    /* how much of the town's height is left as it falls */
    get fall() {
      const v = clamp((this.p - HOP) / (DROP - HOP), 0, 1);
      return 1 - v * v;
    },
    /* how far things have moved to where they stand on the app's map */
    get settled() {
      return smooth(HOP, 0.88, this.p);
    },
    /* how far everything that is only in the forest view has gone */
    get gone() {
      return smooth(HOP, 0.55, this.p);
    },
    /* the names and leaves fade as the hop ends */
    get names() {
      return this.up ? 1 - smooth(0.19, 0.27, this.p) : going ? 0 : 1;
    },
    /* the app's pixels to a map unit, now or where this move is going */
    get k() {
      return (going && going.dir < 0 && going.back ? going.back : above(host.viewport())).k;
    },
  };
}
