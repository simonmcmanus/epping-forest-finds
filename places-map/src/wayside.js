/* 3D navigation: the trees that would hide the walker make way for them, as those by the walk do on the homepage (story.js `dress`). Those near
   the walker, between them and the camera, and beside the way just ahead are drawn at a little over a third, graded with distance. It is the
   shader that does it (cutouts.js), from two small uniforms, so it follows "You" with nothing rewritten tree by tree.
   `youAt`: where the walker is on the land, how much of it there is (0 none, 1 all, eased) and how far round them it reaches.
   `youTo`: the far ends of the two stretches from the walker that it reaches along: towards the camera, and along the way. */
export const SMALLEST = 0.38;
/* all the way small within this share of the reach, and as it was beyond the whole of it */
const CORE = 0.45;
/* how far, in reaches, towards the camera and along the way */
const BACK = 3.5;
const AHEAD = 3;

export const GLSL = `uniform vec4 youAt,youTo;float byYou(vec2 p,vec2 b){vec2 a=youAt.xy,s=b-a;return distance(p,a+s*clamp(dot(p-a,s)/max(dot(s,s),1e-9),0.,1.));}
float wayside(vec2 p){return youAt.z<=0.?1.:1.-${1 - SMALLEST}*youAt.z*(1.-smoothstep(youAt.w*${CORE},youAt.w,min(byYou(p,youTo.xy),byYou(p,youTo.zw))));}`;

/* the same sum as the shader's, of how large a tree at `p` is drawn */
export function sizeBy([x, y], [ax, ay, much, reach], [bx, by, cx, cy]) {
  if (much <= 0) return 1;
  const off = (ex, ey) => {
    const [sx, sy] = [ex - ax, ey - ay];
    const k = Math.min(1, Math.max(0, ((x - ax) * sx + (y - ay) * sy) / Math.max(sx * sx + sy * sy, 1e-9)));
    return Math.hypot(x - ax - sx * k, y - ay - sy * k);
  };
  const t = Math.min(1, Math.max(0, (Math.min(off(bx, by), off(cx, cy)) - reach * CORE) / (reach * (1 - CORE))));
  return 1 - (1 - SMALLEST) * much * (1 - t * t * (3 - 2 * t));
}

/* The far ends of the two stretches, from where the walker is (`you`), where the camera stands over the land (`eye`) and the way
   (`way`, points on the land, in order; none with no way) */
export function ends(you, eye, way, reach) {
  const [dx, dy] = [eye[0] - you[0], eye[1] - you[1]];
  const k = Math.min(1, (reach * BACK) / (Math.hypot(dx, dy) || 1));
  const back = [you[0] + dx * k, you[1] + dy * k];
  /* the nearest of the way to the walker, and so far along it from there */
  let [best, from, on] = [Infinity, 0, you];
  for (let i = 0; i + 1 < way.length; i++) {
    const [a, b] = [way[i], way[i + 1]];
    const [sx, sy] = [b[0] - a[0], b[1] - a[1]];
    const s = Math.min(1, Math.max(0, ((you[0] - a[0]) * sx + (you[1] - a[1]) * sy) / Math.max(sx * sx + sy * sy, 1e-9)));
    const q = [a[0] + sx * s, a[1] + sy * s];
    const d = Math.hypot(q[0] - you[0], q[1] - you[1]);
    if (d < best) [best, from, on] = [d, i, q];
  }
  let [left, at] = [reach * AHEAD, on];
  for (let i = from + 1; i < way.length && left > 0; i++) {
    const d = Math.hypot(way[i][0] - at[0], way[i][1] - at[1]);
    at = d <= left ? way[i] : [at[0] + ((way[i][0] - at[0]) * left) / d, at[1] + ((way[i][1] - at[1]) * left) / d];
    left -= d;
  }
  return [...back, at[0], at[1]];
}

/* Whether what the app says of the way is different enough to be drawn for: a sensor's and a fix's small wanderings are not. In map
   units (111 m), radians of `lean` share and degrees of heading */
const STIR = { you: 0.025, heading: 4, lean: 0.05 };
export function worthDrawing(was, now, xy) {
  if (!was || !now) return !was !== !now;
  const moved = !was.you !== !now.you || (!!now.you && Math.hypot(...((a, b) => [a[0] - b[0], a[1] - b[1]])(xy(...now.you), xy(...was.you))) > STIR.you);
  const turned = (a, b, least, round) => (a === null) !== (b === null) || (a !== null && Math.abs(round ? ((a - b + 540) % 360) - 180 : a - b) > least);
  return moved || !!was.wide !== !!now.wide || turned(was.heading, now.heading, STIR.heading, true) || turned(was.lean, now.lean, STIR.lean)
    || was.way.length !== now.way.length || String(was.way.at(-1)) !== String(now.way.at(-1));
}
