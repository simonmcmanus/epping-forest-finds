/* Fingers, a mouse, a trackpad and a wheel on the 3D map: the ground under them goes with them.
   One finger moves it, two pinch, turn and tilt it, and a double tap, or a wheel, comes nearer to the point it is on. Let go
   of, it glides on and slows down, and past the edge of the land or the nearest and furthest it goes it gives a little
   and comes back. It knows nothing of towns or taps on them (map.js): it moves `view`, once a frame, and says what a
   pointer that went up again had done. */
import { clamp, lerp } from './util.js';

/* how far a pointer moves before it is a drag, in pixels: [mouse, finger] */
const SLOP = [4, 9];
/* a second tap this soon, and this near, belongs to the first; a tap held down for longer than HELD is one by itself */
const AGAIN = 300;
const BESIDE = 40;
const HELD = 200;
/* what each comes nearer by: a double tap, a pixel of a wheel, of a trackpad's pinch, and of a second tap that is dragged */
const TWICE = 2.4;
const WHEEL = 0.0016;
const PINCH = 0.009;
const SLIDE = 0.006;
/* how quickly it follows a wheel and a double tap, a second */
const QUICK = 16;
const SOFTLY = 8.5;
/* a glide loses this share of its speed a second, starts no faster than this and is over at this, in pixels a second */
const SLOWS = 4.2;
const FASTEST = 4200;
const OVER = 10;
/* fingers that bring it nearer or farther by this much of itself a second, or more, are zooming; and a zoom is one that is this much
   nearer or farther, so that a drag, a turn or a tilt is none */
const NEARING = 0.03;
const ZOOMED = 0.05;
/* past an edge it moves this share of the way, and comes back this quickly */
const GIVE = 0.38;
const RETURN = 11;
/* two fingers turn it once they have gone round this far, and tilt it once both have gone up or down this far together */
const TWIST = 0.15;
const TILT = 12;
/* radians a pixel */
const TILTS = 0.005;
/* let go of this much further off than it rests at, it goes back to where it rests */
const PULLED = 1.04;
const TURNS = 0.006;
/* a trackpad's pinch in Safari that has said nothing for this long is over: its end can go missing, in ms */
const SILENT = 1500;
/* the finger that is left after a pinch moves nothing for this long: it is mostly on its way up too, in ms */
const LAST = 110;

/* `edges(v, out)` puts in `out` the nearest place to look at that this view may rest on, with `near` and `far` its nearest
   and furthest; `pitch(dist, bend)` is the tilt it has there, `bend` being the reader's own part of it; `ground(x, y, v, out)`
   is the ground under a point of the screen */
export function hands({ view, edges, pitch, ground, size, tan, calm }) {
  const fingers = new Map();
  let pair = null;
  /* a pinch on a trackpad, as Safari tells of it: how far it has gone since it began, and how much of that the map has */
  let pinch = null;
  /* how far off it was when it was taken hold of */
  let held = 0;
  /* what is left of the last push: ground units, the logarithm of the distance, and radians, all a second */
  const speed = { x: 0, z: 0, d: 0, yaw: 0 };
  /* the point of the screen it went about, or with `about` false the middle of what is in view */
  const at = [0, 0];
  let about = false;
  let gliding = false;
  /* on its way to be `goal` off, with this place on the ground staying under `at` */
  let zooming = null;
  const A0 = [0, 0];
  let bend = 0;
  let last = null;
  let holdTill = 0;
  /* it was moving when it was taken hold of, so that touch only stopped it */
  let stopped = false;

  const A = [0, 0];
  const B = [0, 0];
  const FROM = [0, 0];
  const did = [0, 0, 0, 0];
  const E = { x: 0, z: 0, near: 1, far: 1 };
  const px = () => (2 * view.dist * tan) / size().h;
  const now = () => performance.now();

  /* a change to the view: what was on the ground at FROM is at `at` afterwards. In `did` is how far it went */
  function change(k, yaw, lean) {
    ground(FROM[0], FROM[1], view, A);
    edges(view, E);
    const want = view.dist * k;
    if ((want < E.near && k < 1) || (want > E.far && k > 1)) k = 1 + ((k - 1) * GIVE) / (1 + 5 * Math.abs(Math.log(want / (k < 1 ? E.near : E.far))));
    view.dist *= k;
    view.yaw += yaw;
    bend += lean;
    const p = pitch(view.dist, bend);
    if (lean) bend = p - pitch(view.dist, 0);
    view.pitch = p;
    ground(at[0], at[1], view, B);
    let dx = about ? A[0] - B[0] : 0;
    let dz = about ? A[1] - B[1] : 0;
    /* further past an edge it gives less and less */
    const ox = view.x - E.x;
    const oz = view.z - E.z;
    const out = Math.hypot(ox, oz);
    if (out > 0.01 && dx * ox + dz * oz > 0) {
      const give = GIVE / (1 + (out / px()) * 0.012);
      dx *= give;
      dz *= give;
    }
    view.x += dx;
    view.z += dz;
    /* its push alone, without what only keeps that point where it is as the view turns or comes nearer */
    ground(FROM[0], FROM[1], view, A);
    ground(at[0], at[1], view, B);
    did[0] = about ? A[0] - B[0] : 0;
    did[1] = about ? A[1] - B[1] : 0;
    did[2] = Math.log(k);
    did[3] = yaw;
  }
  /* the speed of that, evened out over a few frames */
  function felt(dt) {
    if (dt <= 0) return;
    const f = 1 - Math.exp(-dt * 32);
    speed.x = lerp(speed.x, did[0] / dt, f);
    speed.z = lerp(speed.z, did[1] / dt, f);
    speed.d = lerp(speed.d, did[2] / dt, f);
    speed.yaw = lerp(speed.yaw, did[3] / dt, f);
  }
  function still() {
    speed.x = speed.z = speed.d = speed.yaw = 0;
  }
  function spot(x, y) {
    at[0] = x;
    at[1] = y;
  }
  const settle = (f) => {
    f.px = f.x;
    f.py = f.y;
  };

  /* ---------- while they are down ---------- */
  function one(f, dt) {
    if (!f.moved) {
      if (Math.hypot(f.x - f.sx, f.y - f.sy) < SLOP[f.touch ? 1 : 0]) return;
      f.moved = true;
      /* from here, not from where it went down: no jump */
      settle(f);
    }
    const dx = f.x - f.px;
    const dy = f.y - f.py;
    if (now() < holdTill) return settle(f);
    if (holdTill) {
      holdTill = 0;
      still();
    }
    about = !f.turns;
    if (f.again) {
      FROM[0] = at[0] = f.sx;
      FROM[1] = at[1] = f.sy;
    } else {
      FROM[0] = f.px;
      FROM[1] = f.py;
      spot(f.x, f.y);
    }
    settle(f);
    if (f.turns) change(1, dx * TURNS, dy * TILTS);
    else change(f.again ? Math.exp(-dy * SLIDE) : 1, 0, 0);
    felt(dt);
  }
  const span = (x, y) => Math.max(12, Math.hypot(x, y));
  function two(a, b, dt) {
    FROM[0] = (a.px + b.px) / 2;
    FROM[1] = (a.py + b.py) / 2;
    const d0 = span(b.px - a.px, b.py - a.py);
    const d1 = span(b.x - a.x, b.y - a.y);
    let spun = Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(b.py - a.py, b.px - a.px);
    spun = Math.atan2(Math.sin(spun), Math.cos(spun));
    const upA = a.y - a.py;
    const upB = b.y - b.py;
    settle(a);
    settle(b);
    about = true;
    spot((a.x + b.x) / 2, (a.y + b.y) / 2);
    pair ||= { way: '', a: 0, b: 0, turned: 0, pulled: 0, twist: false };
    /* both up or both down, and no nearer to each other: a tilt */
    if (!pair.way) {
      pair.a += upA;
      pair.b += upB;
      pair.pulled += d1 - d0;
      const both = pair.a * pair.b > 0 ? Math.min(Math.abs(pair.a), Math.abs(pair.b)) : 0;
      if (both > 2 && both > Math.abs(pair.pulled) * 1.6) {
        if (both < TILT) return;
        pair.way = 'tilt';
      } else if (Math.abs(pair.pulled) > 4 || Math.hypot(pair.a, pair.b) > 6) pair.way = 'free';
    }
    if (pair.way === 'tilt') {
      about = false;
      still();
      change(1, 0, ((upA + upB) / 2) * TILTS);
      return;
    }
    pair.turned += spun;
    change(d0 / d1, pair.twist ? spun : 0, 0);
    felt(dt);
    pair.twist ||= Math.abs(pair.turned) > TWIST;
  }
  function squeeze(p, dt) {
    about = true;
    spot(p.x, p.y);
    [FROM[0], FROM[1]] = at;
    change(p.did / p.scale, p.twist ? p.turn - p.turned : 0, 0);
    felt(dt);
    [p.did, p.turned] = [p.scale, p.turn];
    p.twist ||= Math.abs(p.turn - p.from) > TWIST;
  }
  function apply(dt) {
    if (pinch) return squeeze(pinch, dt);
    const [a, b] = fingers.values();
    if (b) two(a, b, dt);
    else if (a) one(a, dt);
  }

  /* ---------- once they are up ---------- */
  function glide(dt) {
    const left = Math.exp(-SLOWS * dt);
    const far = (1 - left) / SLOWS;
    ground(at[0], at[1], view, A);
    edges(view, E);
    const d = Math.exp(speed.d * far);
    if (view.dist * d < E.near || view.dist * d > E.far) speed.d *= Math.exp(-20 * dt);
    view.dist *= Math.exp(speed.d * far);
    view.yaw += speed.yaw * far;
    view.pitch = pitch(view.dist, bend);
    ground(at[0], at[1], view, B);
    view.x += (about ? A[0] - B[0] : 0) + speed.x * far;
    view.z += (about ? A[1] - B[1] : 0) + speed.z * far;
    speed.x *= left;
    speed.z *= left;
    speed.d *= left;
    speed.yaw *= left;
    edges(view, E);
    if (Math.hypot(view.x - E.x, view.z - E.z) > 0.01) {
      speed.x *= Math.exp(-14 * dt);
      speed.z *= Math.exp(-14 * dt);
    }
    if (Math.hypot(speed.x, speed.z) / px() < OVER && Math.abs(speed.d) < 0.03 && Math.abs(speed.yaw) < 0.02) {
      gliding = false;
      still();
    }
  }
  function zoom(dt) {
    const f = calm() ? 1 : 1 - Math.exp(-zooming.rate * dt);
    const { goal } = zooming;
    view.dist *= Math.pow(goal / view.dist, f);
    const over = Math.abs(Math.log(goal / view.dist)) < 0.002;
    if (over) view.dist = goal;
    view.pitch = pitch(view.dist, bend);
    ground(at[0], at[1], view, B);
    view.x += A0[0] - B[0];
    view.z += A0[1] - B[1];
    if (over) zooming = null;
  }
  /* back inside the edges. False once it is there */
  function back(dt) {
    edges(view, E);
    const dist = clamp(view.dist, E.near, E.far);
    if (Math.abs(view.x - E.x) + Math.abs(view.z - E.z) < 0.02 && Math.abs(dist / view.dist - 1) < 0.0005) {
      if (view.x === E.x && view.z === E.z && view.dist === dist) return false;
      Object.assign(view, { x: E.x, z: E.z, dist });
      return true;
    }
    const f = calm() ? 1 : 1 - Math.exp(-RETURN * dt);
    view.x += (E.x - view.x) * f;
    view.z += (E.z - view.z) * f;
    view.dist *= Math.pow(dist / view.dist, f);
    view.pitch = pitch(view.dist, bend);
    return true;
  }
  let outside = false;

  const free = () => {
    gliding = false;
    zooming = null;
    still();
  };
  /* the reader's own part of the tilt there is now */
  const take = () => {
    bend = view.pitch - pitch(view.dist, 0);
  };
  function nearer(x, y, k, rate) {
    edges(view, E);
    const from = zooming ? zooming.goal : view.dist;
    const goal = clamp(from * k, E.near, E.far);
    gliding = false;
    still();
    if (Math.abs(goal / view.dist - 1) < 0.0005) return;
    spot(x, y);
    ground(x, y, view, A0);
    zooming = { goal, rate };
  }

  /* Let go of: it glides on. True for one that was pushed out past the whole of it: that is where it goes, straight */
  function letGo(glides) {
    edges(view, E);
    outside = true;
    if (glides && view.dist > E.far * PULLED) {
      still();
      return true;
    }
    if (!glides) {
      still();
      return false;
    }
    const fast = Math.hypot(speed.x, speed.z) / px();
    if (fast > FASTEST) {
      speed.x *= FASTEST / fast;
      speed.z *= FASTEST / fast;
    }
    speed.d = clamp(speed.d, -2.6, 2.6);
    speed.yaw = clamp(speed.yaw, -2, 2);
    gliding = true;
    return false;
  }

  return {
    /* `stops`: something else was moving it until now. 'stopped' when it was still moving, and this touch only stopped it; 'again' when it is the second tap of two */
    down(id, x, y, { touch = true, turns = false, stops = false, once = false } = {}) {
      if (!fingers.size) {
        stopped = stops || (gliding && Math.hypot(speed.x, speed.z) / px() > 60) || (!!zooming && touch);
        take();
        held = view.dist;
      }
      free();
      pinch = null;
      const again = touch && !once && !fingers.size && !!last && now() - last.t < AGAIN && Math.hypot(x - last.x, y - last.y) < BESIDE;
      last = null;
      for (const f of fingers.values()) Object.assign(f, { moved: true, taps: false });
      fingers.set(id, { x, y, px: x, py: y, sx: x, sy: y, t: now(), touch, turns, again, moved: fingers.size > 0, taps: !fingers.size });
      pair = null;
      holdTill = 0;
      return stopped ? 'stopped' : again ? 'again' : '';
    },
    move(id, x, y) {
      const f = fingers.get(id);
      if (!f) return false;
      f.x = x;
      f.y = y;
      return f.moved || Math.hypot(x - f.sx, y - f.sy) >= SLOP[f.touch ? 1 : 0];
    },
    /* What it had done: null for a drag, `whole` for one that pulled it out past all of it, or a tap: `twice` the second of
       two, `held` one that was no part of two */
    up(id, cancelled) {
      const f = fingers.get(id);
      if (!f) return null;
      apply(0);
      fingers.delete(id);
      if (fingers.size) {
        const [rest] = fingers.values();
        settle(rest);
        pair = null;
        holdTill = now() + LAST;
        return null;
      }
      const glides = !cancelled && f.moved && !calm() && !(holdTill && now() > holdTill);
      pair = null;
      holdTill = 0;
      if (letGo(glides)) return { whole: true };
      /* A tap that moved nothing, within the edges, leaves nothing to settle. What it opens may move the camera's home before
         the next frame, which a frame of settling would undo: it takes the camera as it is for where it is to be */
      if (!f.moved && !cancelled && !stopped && Math.abs(view.x - E.x) + Math.abs(view.z - E.z) < 0.02 && view.dist >= E.near && view.dist <= E.far) outside = false;
      if (f.moved || cancelled || !f.taps || stopped) return null;
      if (f.again) {
        nearer(f.x, f.y, 1 / TWICE, SOFTLY);
        return { twice: true };
      }
      const held = !f.touch || now() - f.t > HELD;
      if (!held) last = { x: f.x, y: f.y, t: now() };
      return { held };
    },
    /* A trackpad's pinch in Safari: how much larger it has made things, and how far it has turned them in radians, both since it
       began. A phone sends the same beside its touches, and there the touches count: with a finger down this is nothing.
       `over` ends it, and is true for one that went out past the whole of it */
    pinched(x, y, scale, turn, { starts = false, over = false } = {}) {
      if (fingers.size || !(scale > 0)) {
        pinch = null;
        return false;
      }
      if (starts || (!pinch && !over)) {
        take();
        free();
        pinch = { did: scale, turned: turn, from: turn, twist: false };
        held = view.dist;
      }
      if (!pinch) return false;
      Object.assign(pinch, { x, y, scale, turn, t: now() });
      if (!over) return false;
      squeeze(pinch, 0);
      pinch = null;
      return letGo(!calm());
    },
    wheel(x, y, pixels, pinched) {
      if (fingers.size || pinch) return;
      if (!zooming) take();
      nearer(x, y, Math.exp(clamp(pixels, -900, 900) * (pinched ? PINCH : WHEEL)), QUICK);
    },
    /* one frame of it. False when there was nothing to do */
    step(dt) {
      if (pinch && now() - pinch.t > SILENT) {
        pinch = null;
        letGo(false);
      }
      if (fingers.size || pinch) {
        apply(dt);
        return true;
      }
      if (gliding) glide(dt);
      else if (zooming) zoom(dt);
      else if (!outside) return false;
      outside = back(dt) || gliding || !!zooming;
      /* pulled in from an edge as it zooms: it goes on about where that point is now */
      if (zooming) ground(at[0], at[1], view, A0);
      return true;
    },
    /* the camera is being moved by something else: the pointers that are down carry on from where they are then */
    wait() {
      for (const f of fingers.values()) settle(f);
      if (pinch) [pinch.did, pinch.turned] = [pinch.scale, pinch.turn];
      free();
      outside = false;
      take();
    },
    clear() {
      fingers.clear();
      pair = pinch = last = null;
      free();
      outside = stopped = false;
    },
    get size() {
      return fingers.size;
    },
    has: (id) => fingers.has(id),
    /* the point of the screen that it is held by */
    at,
    /* takes the map along with something on it that has moved this far, and is held */
    carry(x, z) {
      view.x += x;
      view.z += z;
      A0[0] += x;
      A0[1] += z;
    },
    /* Where a zoom that is on its way ends, for one that is known: a wheel's or a double tap's, and a glide's. Else null */
    ahead() {
      if (fingers.size || pinch || !(zooming || gliding)) return null;
      edges(view, E);
      const dist = clamp(zooming ? zooming.goal : view.dist * Math.exp(speed.d / SLOWS), E.near, E.far);
      if (Math.abs(Math.log(dist / view.dist)) < ZOOMED) return null;
      const end = { ...view, dist, pitch: pitch(dist, bend) };
      ground(at[0], at[1], end, B);
      if (zooming) {
        end.x += A0[0] - B[0];
        end.z += A0[1] - B[1];
      } else {
        ground(at[0], at[1], view, A);
        end.x += (about ? A[0] - B[0] : 0) + speed.x / SLOWS;
        end.z += (about ? A[1] - B[1] : 0) + speed.z / SLOWS;
      }
      return end;
    },
    get held() {
      return fingers.size > 0 || !!pinch;
    },
    /* fingers that have zoomed it and are now still */
    get rested() {
      return this.held && Math.abs(Math.log(view.dist / held)) >= ZOOMED && Math.abs(speed.d) < NEARING && Math.abs(speed.yaw) < 0.02 && Math.hypot(speed.x, speed.z) / px() < OVER;
    },
    /* While fingers are drawing it nearer or farther, where that ends is not known: the view that it is at in `seconds` if they go on as
       they are, about the point that they hold it by. Else null */
    coming(seconds) {
      if (!this.held || Math.abs(speed.d) < NEARING) return null;
      edges(view, E);
      const dist = clamp(view.dist * Math.exp(speed.d * seconds), E.near, E.far);
      const soon = { ...view, dist, pitch: pitch(dist, bend) };
      ground(at[0], at[1], view, A);
      ground(at[0], at[1], soon, B);
      soon.x += A[0] - B[0];
      soon.z += A[1] - B[1];
      return soon;
    },
    /* on its way somewhere, or in somebody's hands */
    get busy() {
      return fingers.size > 0 || !!pinch || gliding || !!zooming || outside;
    },
    /* how long to wait for the second tap of two, in ms */
    AGAIN: 230,
  };
}
