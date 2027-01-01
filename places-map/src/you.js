/* You: a solid marker standing on the land, so it tilts and rises with the map. Trees and buildings can pass in front of it. When something
   does, its bubble comes up on its stem by as much as shows it above them, and back down once the view is clear. The stem and the dot are
   never hidden: a building is far larger than it stands in life, and would take where the reader is with it. Its foot is the 2D map's blue dot,
   lying on the land, and from there a soft cone on the ground shows which way the phone faces while the app knows. */
import * as T from 'three';
import { METRE } from './plan.js';
import { clamp, cnv, lerp, smooth } from './util.js';
/* The app's own two blues, by day and at night, as red, green and blue: the token --you-blue-rgb (css/base.css), which the app hands
   in (`blue`). These stand in on a page without the app's styles (the homepage), and a unit test holds them equal to the token. */
export const YOU_BLUE = { day: '31, 94, 255', night: '112, 163, 255' };
/* the word on the bubble: white on the day's blue, dark on the night's, which is too light to carry white */
const NIGHT_INK = '#0d1520';
const
  /* In pixels of the page, wherever on a raised town it stands: the bubble's picture, as large as one of the app's pins, and the dot's */
  WIDE = 49,
  DOT = 25,
  /* what stands in front lifts it the further the more of its width that covers, all the way from this many pixels, and never by more than the other */
  SOFT = 14,
  HIGH = 150,
  /* The 2D map's cone (drawUserRadarOverlay, js/renderer.js): so long, or this many pixels, and so many degrees to either side */
  CONE = 80 * METRE,
  LEAST = 64,
  SPREAD = 24,
  /* a new fix no further off than this, in map units, is a step: it goes there over the ground */
  STEPS = 4;
const short = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
export function youMarker({ aniso, calm, font, pr, cam, size, things, lean, facing, dark, blue, opened, drop }) {
  /* `night`: which of the two they are painted in; `tone`: that blue */
  let night = !!dark(),
    tone = '';
  const toneNow = () => blue?.() || YOU_BLUE[night ? 'night' : 'day'],
    pictures = [];
  tone = toneNow();
  const paint = (w, h, f) => {
    const c = cnv(w, h),
      g = c.getContext('2d');
    f(g);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = aniso;
    pictures.push(() => {
      g.clearRect(0, 0, w, h);
      f(g);
      t.needsUpdate = true;
    });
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
      g.fillStyle = `rgb(${tone})`;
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
      g.fillStyle = night ? NIGHT_INK : '#fff';
      g.fillText('You', 192, 136);
    }),
    RATIO = 320 / 384;
  /* as the 2D map draws it (drawUser, js/renderer.js), 12.5 pixels of the page from its middle to its edge */
  const disc = paint(256, 256, (g) => {
    const round = (r, fill, line, w) => {
      g.beginPath();
      g.arc(128, 128, r, 0, 7);
      g.fillStyle = fill;
      g.fill();
      if (!w) return;
      g.strokeStyle = line;
      g.lineWidth = w;
      g.stroke();
    };
    round(119, `rgba(${tone},.2)`, 'rgba(255,255,255,.9)', 12);
    round(70, `rgb(${tone})`, '#fff', 28);
    round(21, '#fff');
  });
  /* the cone, pointing north from the middle of the lower edge. White, to be given the blue of the day or the night */
  const fan = paint(512, 512, (g) => {
    const [x, y, r, s] = [256, 508, 500, (SPREAD * Math.PI) / 180];
    const q = g.createRadialGradient(x, y, r * 0.05, x, y, r);
    q.addColorStop(0, 'rgba(255,255,255,.85)');
    q.addColorStop(0.55, 'rgba(255,255,255,.48)');
    q.addColorStop(1, 'rgba(255,255,255,.14)');
    g.beginPath();
    g.moveTo(x, y);
    g.arc(x, y, r, -Math.PI / 2 - s, -Math.PI / 2 + s);
    g.closePath();
    g.fillStyle = q;
    g.fill();
    g.lineWidth = 8;
    [0.42, 0.7, 0.985].forEach((k, i) => {
      g.beginPath();
      g.arc(x, y, r * k, -Math.PI / 2 - s, -Math.PI / 2 + s);
      g.strokeStyle = `rgba(255,255,255,${[0.5, 0.65, 0.95][i]})`;
      g.stroke();
    });
  });
  const ring = paint(256, 256, (g) => {
    const q = g.createRadialGradient(128, 128, 20, 128, 128, 126);
    q.addColorStop(0, `rgba(${tone},.15)`);
    q.addColorStop(0.8, `rgba(${tone},.5)`);
    q.addColorStop(0.93, 'rgba(120,165,255,.95)');
    q.addColorStop(1, `rgba(${tone},0)`);
    g.fillStyle = q;
    g.fillRect(0, 0, 256, 256);
  });
  const root = new T.Group();
  root.visible = false;
  /* where the reader is: null when nowhere on this land. `on`: where it was last. `went`: it has moved since the last frame */
  let at = null,
    on = [0, 0],
    went = false,
    /* where the last move that counted took it */
    counted = [0, 0],
    near = [],
    near0 = null,
    made = null,
    stood = null,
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
  const flat1 = new T.PlaneGeometry(1, 1);
  flat1.rotateX(-Math.PI / 2);
  flat1.translate(0, 0, -0.5);
  const cone = add(new T.Mesh(flat1, new T.MeshBasicMaterial(o(fan))), 19),
    wave = add(new T.Mesh(flat, new T.MeshBasicMaterial(o(ring))), 20),
    dot = add(new T.Mesh(flat, new T.MeshBasicMaterial({ ...o(disc), depthTest: false })), 21);
  const rod = new T.CylinderGeometry(1, 1, 1, 10);
  rod.translate(0, 0.5, 0);
  const stems = ['#ffffff', `rgb(${tone.replace(/ /g, '')})`].map((c, i) =>
    add(
      new T.Mesh(rod, new T.MeshBasicMaterial({ color: c, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false })),
      22 + i,
    ),
  );
  const bubble = add(new T.Sprite(new T.SpriteMaterial(o(pin))), 24);
  bubble.center.set(0.5, 0.02);
  /* on the homepage it falls onto the map (story/drop.js) */
  if (drop) root.add(drop.land);
  const up = new T.Vector3(),
    fwd = new T.Vector3(),
    foot = new T.Vector3(),
    top0 = new T.Vector3();
  /* over the whole forest it is as wide as this, in map units */
  const wide = (px) => Math.min(Math.max(7.4, 36 / px), 76 / px);
  /* `y`: how far up it is, in pixels of the page, with its speed, and how far it wants to be */
  let y = 0,
    v = 0,
    goal = 0,
    rest = 0,
    fresh = false,
    /* how much of the bubble there is: none where it would stand over the pin of the place that is open */
    full = 1,
    alone = false,
    /* the way the phone faces, in degrees from north, how much of the cone there is, and whether either is changing */
    face = 0,
    glow = 0,
    busy = false,
    shape = { W: 0, px: 1, len: 0, height: 0 },
    /* how it comes down, where it does */
    falls = null;
  /* how many pixels of the page a map unit takes just where it stands: the land of a raised town is much nearer the camera than the open ground */
  function here() {
    cam.getWorldDirection(fwd);
    up.setFromMatrixColumn(cam.matrixWorld, 1);
    foot.set(on[0], (root.parent?.position.y || 0) + floor, on[1]);
    const deep = Math.max(0.5, (foot.x - cam.position.x) * fwd.x + (foot.y - cam.position.y) * fwd.y + (foot.z - cam.position.z) * fwd.z);
    return size().h / (2 * deep * Math.tan((cam.fov * Math.PI) / 360));
  }
  /* how far up the bubble has to be to be seen past everything standing nearer the camera, by no more than that. It changes evenly as things
     pass before it, so that it does not jump while the map is turned */
  function clear(W, px) {
    const L = lean(),
      a = up.x * L,
      b = 1 - L + up.y * L,
      c = up.z * L,
      l = Math.hypot(a, b, c),
      fl = Math.hypot(fwd.x, fwd.z) || 1,
      p0 = pr(foot.x, foot.y, foot.z),
      [x0, x1, low] = [p0[0] - W * 0.45, p0[0] + W * 0.45, p0[1] - W * RATIO * 0.22],
      beside = -Math.min(0.1, 1.5 / px);
    let most = 0;
    for (const q of near) {
      const [dx, dz] = [q.x - on[0], q.z - on[1]];
      const off = (dx * fwd.x + dz * fwd.z) / fl;
      if (off > beside) continue;
      const w = q.w() * px * 0.36;
      if ((Math.abs(dx * fwd.z - dz * fwd.x) / fl) * px > (W / 2 + w) * 1.5 + SOFT) continue;
      const h = q.h() * 0.92;
      /* too small, or so far before it that it is seen over that: what is behind the camera is among these */
      if (h * px < 3 || -off > h * 3) continue;
      const g = q.lift(),
        p = pr(q.x, g, q.z),
        t = q.stiff ? pr(q.x, g + h, q.z) : pr(q.x + (a / l) * h, g + (b / l) * h, q.z + (c / l) * h),
        over = Math.min(x1, Math.max(p[0], t[0]) + w) - Math.max(x0, Math.min(p[0], t[0]) - w);
      if (over > 0 && t[1] < low) most = Math.max(most, (low - t[1]) * smooth(0, SOFT, over));
    }
    return Math.min(HIGH, most);
  }
  /* the pin of the place that is open is so near that one of them would hide the other */
  function crowded(W) {
    const pin = opened();
    if (!pin) return false;
    const p = pr(foot.x, foot.y, foot.z),
      more = alone ? 8 : 0;
    return Math.abs(pin[0] - p[0]) < W + more && p[1] - goal - W * RATIO < pin[1] + more && p[1] > pin[1] - W - more;
  }
  /* how far over its place the falling bubble is, in pixels of the page: at first all of it is above the top of the screen */
  const above = () => falls.up * (((1 - top0.copy(foot).project(cam).y) / 2) * size().h + shape.W * RATIO * 2);
  return {
    root,
    textures: [pin, disc, ring, fan],
    /* stand here, on this piece of land (or on the open ground, `depth` lower); null takes the marker away */
    place(spot, group, depth) {
      if (!spot) {
        went ||= !!at;
        at = null;
        return;
      }
      if (at && at[0] === spot[0] && at[1] === spot[1] && ground === group) return;
      /* the app itself glides from one fix to the next, and the map goes with it: so does this, in the same frame. Far off, it comes there anew */
      fresh ||= !at || !root.visible || Math.hypot(spot[0] - on[0], spot[1] - on[1]) > STEPS;
      at = on = spot;
      /* a fix that wobbles by less than a pixel on the screen is no move, until those add up to one */
      if (fresh || ground !== group || Math.hypot(spot[0] - counted[0], spot[1] - counted[1]) * shape.px >= 1) {
        went = true;
        counted = spot;
      }
      ground = group;
      floor = -depth;
      group.add(root);
    },
    /* it is still on its way somewhere, or turning */
    get lively() {
      return busy;
    },
    /* it has moved since it was last drawn */
    get due() {
      return went;
    },
    /* the app knows something that is not to be seen yet: another way that the phone faces */
    get stale() {
      const f = facing();
      return !!at && root.visible && ((f === null) !== (glow === 0) || (f !== null && Math.abs(short(f - face)) > 1));
    },
    /* where it is on the screen, for tests: its foot, the bubble's box, and which way the cone points there, in degrees from straight up */
    spot() {
      if (!at || !root.visible) return null;
      here();
      const p = pr(foot.x, foot.y, foot.z),
        a = (face * Math.PI) / 180,
        q = pr(foot.x + Math.sin(a) * 0.05, foot.y, foot.z - Math.cos(a) * 0.05),
        W = shape.W * full * 0.964,
        [wide1, tall1, high1] = falls ? [falls.wide, falls.high, above()] : [1, 1, 0];
      return {
        foot: p,
        bubble: full > 0.02 ? [p[0] - (W * wide1) / 2, p[1] - y - high1 - shape.W * full * RATIO * tall1 * 0.96, W * wide1, shape.W * full * RATIO * tall1 * 0.94] : null,
        rise: y,
        cone: glow ? { there: glow, long: shape.len, points: (Math.atan2(q[0] - p[0], p[1] - q[1]) * 180) / Math.PI } : null,
      };
    },
    /* `px`: pixels to a map unit on the open ground. `raised`, 0 to 1: how far it is a town that is seen, and not the whole forest.
       `still`: nothing near it has moved, so what hides it has not changed either. `town`: the one it stands on. `built`: the list of
       all the buildings there are, another one once some are put up or given back */
    step(dt, now, { px: open, raised, shown, still, town, built }) {
      if (night !== !!dark()) {
        night = !!dark();
        tone = toneNow();
        for (const again of pictures) again();
        stems[1].material.color.setStyle(`rgb(${tone.replace(/ /g, '')})`);
      }
      root.visible = !!at && shown > 0.01;
      if (!root.visible) {
        /* nothing of it is to be drawn: no frame is owed for it, and what is in front of it is looked at anew when it is */
        busy = went = false;
        rest = 0;
        return;
      }
      if (!near0 || made !== (town?.fine || null) || stood !== built || Math.hypot(on[0] - near0[0], on[1] - near0[1]) > 0.5) {
        near = things(on, town);
        near0 = [...on];
        made = town?.fine || null;
        stood = built;
        rest = 0;
      }
      const px = here(),
        W = lerp(wide(open) * px, WIDE, raised),
        D = lerp(W * 0.42, DOT, raised) * shown;
      falls = drop?.step(dt, foot, W / px, px, tone) || null;
      if (falls?.waits) {
        /* its time has not come: it is `fresh` until then */
        root.visible = went = false;
        busy = falls.busy;
        return;
      }
      rest = still && !went ? rest + 1 : 0;
      const want = rest < 40 || fresh ? clear(W, px) : goal;
      const before = [y, full, face, glow];
      /* up as far as it has to be at once, and down again only slowly, or it would nod at every tree that goes by */
      goal = want > goal || fresh || calm() ? want : lerp(goal, want, 1 - Math.exp(-dt * 3.2));
      alone = crowded(W);
      const f = facing();
      /* the app evens it out itself, and turns the map by it */
      if (f !== null) face = f;
      if (calm()) glow = f === null ? 0 : 1;
      else glow = clamp(glow + (f === null ? -dt / 0.6 : dt / 0.3), 0, 1);
      /* where it has just come it is in sight from the start */
      if (calm() || fresh) {
        y = goal;
        v = 0;
        full = alone ? 0 : 1;
      } else {
        full = clamp(full + ((alone ? -1 : 1) * dt) / 0.2, 0, 1);
        for (let i = 0; i < 4; i++) {
          v += (((goal - y) * 110 - v * 17) * dt) / 4;
          y += (v * dt) / 4;
        }
      }
      /* it comes down to the ground, and up from there on its stem */
      if (falls && falls.hit < 0) y = v = 0;
      fresh = false;
      busy = !!falls?.busy || went || Math.abs(y - before[0]) > 0.1 || full !== before[1] || Math.abs(face - before[2]) > 0.15 || glow !== before[3];
      went = false;
      const size1 = smooth(0, 1, full),
        H = (W * shown * size1) / px,
        low = (0.16 * Math.min(1, 8 / px)) + floor,
        /* a tree or a house just behind it leans or reaches over it: it is drawn a little nearer than it stands, and as large as if it were not */
        by = 14 / px / Math.max(1, foot.distanceTo(cam.position)),
        top = (Math.max(0, y) * shown * size1) / px / Math.max(0.35, up.y),
        u = calm() ? 0.5 : (now % 2600) / 2600;
      shape = { W: W * shown, px, len: 0, height: top };
      root.position.set(on[0], low, on[1]);
      bubble.visible = size1 > 0.01;
      bubble.scale.set(H * (1 - by), H * RATIO * (1 - by), 1);
      bubble.position.set((cam.position.x - on[0]) * by, lerp(top, cam.position.y - foot.y, by), (cam.position.z - on[1]) * by);
      dot.scale.setScalar(D / px);
      if (drop) {
        bubble.material.depthTest = !falls;
        /* on the homepage the dot comes first and the wording with the bubble; after that it is the dot alone, without the stem (drop.js) */
        bubble.material.opacity = falls ? falls.word : drop.spent ? 0 : 1;
        if (falls) {
          bubble.scale.x *= falls.wide;
          bubble.scale.y *= falls.high;
          bubble.position.addScaledVector(up, above() / px);
          dot.scale.multiplyScalar(falls.dot);
        }
      }
      stems.forEach((m, i) => {
        const r = H * (i ? 0.026 : 0.05);
        /* it is the bubble's: it fades as that does, and nothing of it is left over the dot */
        m.material.opacity = bubble.material.opacity;
        m.visible = y * shown * size1 > 2 && m.material.opacity > 0;
        m.scale.set(r, top + H * 0.06, r);
      });
      wave.scale.setScalar((D / px) * (0.7 + u * 1.9));
      wave.material.opacity = (1 - u) * lerp(1, 0.6, raised) * (falls ? smooth(0.7, 1.2, falls.hit) : 1);
      const len = Math.min(size().w * 0.45, Math.max(CONE * px, LEAST * raised)) * shown;
      shape.len = len;
      cone.visible = glow > 0.01 && len > D * 0.6;
      cone.scale.setScalar(len / px);
      cone.rotation.y = (-face * Math.PI) / 180;
      cone.material.color.setStyle(`rgb(${tone.replace(/ /g, '')})`);
      cone.material.opacity = smooth(0, 1, glow) * raised;
    },
  };
}
