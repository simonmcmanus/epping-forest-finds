/* You: a solid marker standing on the land, so it shrinks, tilts and rises with the map. Trees and buildings can pass in
   front of it. When something does, it waits a moment, then springs up on its stem until it shows above them, and
   settles back down once the view is clear. */
import * as T from 'three';
import { cnv } from './util.js';
const BLUE = '#1f5eff',
  WAIT_UP = 0.28,
  WAIT_DOWN = 0.5,
  TOP = 40,
  STEP = 0.7;
export function youMarker({ aniso, calm, font, pr, cam, things, lean }) {
  const paint = (w, h, f) => {
    const c = cnv(w, h);
    f(c.getContext('2d'));
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = aniso;
    return t;
  };
  /* a speech bubble with a short tail; the stem carries on from the tail to the ground */
  const pin = paint(384, 320, (g) => {
      const p = new Path2D();
      p.moveTo(192, 312);
      p.bezierCurveTo(180, 280, 160, 254, 130, 236);
      p.arcTo(20, 236, 20, 130, 86);
      p.arcTo(20, 24, 130, 24, 86);
      p.lineTo(254, 24);
      p.arcTo(364, 24, 364, 130, 86);
      p.arcTo(364, 236, 254, 236, 86);
      p.lineTo(254, 236);
      p.bezierCurveTo(224, 254, 204, 280, 192, 312);
      p.closePath();
      g.lineJoin = 'round';
      g.strokeStyle = '#fff';
      g.lineWidth = 26;
      g.stroke(p);
      g.fillStyle = BLUE;
      g.fill(p);
      const q = g.createLinearGradient(0, 20, 0, 312);
      q.addColorStop(0, 'rgba(255,255,255,.22)');
      q.addColorStop(0.5, 'rgba(255,255,255,0)');
      q.addColorStop(1, 'rgba(5,20,80,.3)');
      g.fillStyle = q;
      g.fill(p);
      g.font = font(136);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#fff';
      g.fillText('You', 192, 136);
    }),
    RATIO = 320 / 384;
  const disc = paint(256, 256, (g) => {
    g.beginPath();
    g.arc(128, 128, 120, 0, 7);
    g.fillStyle = '#fff';
    g.fill();
    g.beginPath();
    g.arc(128, 128, 86, 0, 7);
    g.fillStyle = BLUE;
    g.fill();
  });
  const ring = paint(256, 256, (g) => {
    const q = g.createRadialGradient(128, 128, 20, 128, 128, 126);
    q.addColorStop(0, 'rgba(31,94,255,.15)');
    q.addColorStop(0.8, 'rgba(31,94,255,.5)');
    q.addColorStop(0.93, 'rgba(120,165,255,.95)');
    q.addColorStop(1, 'rgba(31,94,255,0)');
    g.fillStyle = q;
    g.fillRect(0, 0, 256, 256);
  });
  const root = new T.Group();
  root.visible = false;
  let at = null,
    near = [],
    ground = null,
    floor = 0;
  const flat = new T.PlaneGeometry(1, 1);
  flat.rotateX(-Math.PI / 2);
  const o = (m) => ({ map: m, transparent: true, depthWrite: false, fog: false, toneMapped: false });
  const add = (m, order) => {
    m.renderOrder = order;
    root.add(m);
    return m;
  };
  const wave = add(new T.Mesh(flat, new T.MeshBasicMaterial(o(ring))), 20),
    dot = add(new T.Mesh(flat, new T.MeshBasicMaterial(o(disc))), 21);
  const rod = new T.CylinderGeometry(1, 1, 1, 10);
  rod.translate(0, 0.5, 0);
  const stems = ['#ffffff', BLUE].map((c, i) =>
    add(
      new T.Mesh(rod, new T.MeshBasicMaterial({ color: c, transparent: true, depthWrite: false, fog: false, toneMapped: false })),
      22 + i,
    ),
  );
  const bubble = add(new T.Sprite(new T.SpriteMaterial(o(pin))), 24);
  bubble.center.set(0.5, 0.02);
  const up = new T.Vector3(),
    fwd = new T.Vector3();
  const wide = (px) => Math.min(Math.max(7.4, 36 / px), 76 / px);
  let y = 0,
    v = 0,
    goal = 0,
    held = 0,
    n = 0,
    rest = 0,
    fresh = false;
  /* the lowest the bubble can sit and still be seen past everything standing nearer the camera */
  function clear(H, px) {
    up.setFromMatrixColumn(cam.matrixWorld, 1);
    cam.getWorldDirection(fwd);
    const L = lean(),
      a = up.x * L,
      b = 1 - L + up.y * L,
      c = up.z * L,
      l = Math.hypot(a, b, c),
      base = root.parent.position.y,
      fl = Math.hypot(fwd.x, fwd.z) || 1,
      boxes = [];
    for (const q of near) {
      const d = ((q.x - at[0]) * fwd.x + (q.z - at[1]) * fwd.z) / fl;
      if (d > -0.1) continue;
      const h = q.h() * 0.92,
        g = q.lift(),
        p = pr(q.x, g, q.z),
        t = pr(q.x + (a / l) * h, g + (b / l) * h, q.z + (c / l) * h),
        r = q.w() * px * 0.36;
      boxes.push([Math.min(p[0], t[0]) - r, t[1], Math.max(p[0], t[0]) + r, p[1]]);
    }
    const hw = H * px * 0.43,
      hh = H * RATIO * px;
    for (let r = 0; r <= TOP; r += STEP) {
      const p = pr(at[0], base + floor + 0.16 + r, at[1]),
        x0 = p[0] - hw,
        x1 = p[0] + hw,
        y0 = p[1] - hh * 0.95,
        y1 = p[1] - hh * 0.2;
      if (!boxes.some((k) => k[0] < x1 && k[2] > x0 && k[1] < y1 && k[3] > y0)) return r;
    }
    return 0;
  }
  return {
    root,
    textures: [pin, disc, ring],
    /* stand here, on this piece of land (or on the open ground, `depth` lower); null takes the marker away */
    place(spot, group, depth) {
      if (!spot) {
        at = null;
        return;
      }
      if (at && at[0] === spot[0] && at[1] === spot[1] && ground === group) return;
      /* on the way from one fix to the next, which is a walk and not another place */
      if (at && ground === group && Math.hypot(spot[0] - at[0], spot[1] - at[1]) < 0.5) {
        at = spot;
        root.position.set(at[0], floor + 0.16, at[1]);
        return;
      }
      at = spot;
      ground = group;
      floor = -depth;
      fresh = true;
      root.position.set(at[0], floor + 0.16, at[1]);
      group.add(root);
      near = things().filter((q) => Math.hypot(q.x - at[0], q.z - at[1]) < 48);
    },
    /* `still`: nothing near it has moved, so what hides it has not changed either */
    step(dt, now, px, shown, still) {
      root.visible = !!at && shown > 0.01;
      if (!root.visible) return;
      const H = wide(px) * shown;
      rest = still ? rest + 1 : 0;
      /* where it has just come it is in sight from the start */
      if (fresh) {
        fresh = false;
        y = goal = clear(wide(px), px);
      }
      if (rest < 40 && (n++ % 5 === 0 || calm())) {
        const want = clear(wide(px), px),
          t = now / 1000;
        if (Math.abs(want - goal) < STEP * 0.9) held = 0;
        else {
          held = held || t;
          if (calm() || t - held > (want > goal ? WAIT_UP : WAIT_DOWN)) {
            goal = want;
            held = 0;
          }
        }
      }
      if (calm()) {
        y = goal;
        v = 0;
      } else
        for (let i = 0; i < 4; i++) {
          v += (((goal - y) * 120 - v * 13) * dt) / 4;
          y += (v * dt) / 4;
        }
      const top = Math.max(0, y) * shown,
        D = H * 0.3,
        u = calm() ? 0.5 : (now % 2600) / 2600;
      bubble.scale.set(H, H * RATIO, 1);
      bubble.position.y = top;
      dot.scale.setScalar(D);
      stems.forEach((m, i) => {
        const r = H * (i ? 0.026 : 0.05);
        m.visible = top > 0.3;
        m.scale.set(r, top + H * 0.06, r);
      });
      wave.scale.setScalar(D * (1 + u * 2.6));
      wave.material.opacity = 1 - u;
    },
  };
}
