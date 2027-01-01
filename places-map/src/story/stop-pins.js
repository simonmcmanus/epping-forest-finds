/* The numbered pins of a walk's stops, as the app has them on its maps (`drawWalkPin`, js/renderer.js, which a test holds this to): the point is on the stop, or on the roof of the building
   that the stop is. They keep their size on the screen, and the one that a walk has just come to is larger (`CALLED`, times) */

/* how large its head is, how large its number and how wide its rim are, in pixels, and its colours by day and at night: a stop that is still to come */
export const HEAD = 11;
export const CALLED = 17 / HEAD;
const LETTERS = 12;
const RIM = 2;
export const LOOKS = [{ fill: '#806100', rim: '#fff', ink: '#fff' }, { fill: '#e0b23a', rim: '#10161c', ink: '#10161c' }];
/* the middle of its head is so many times as far over its point as that is wide */
const STANDS = 1.55;
/* what it takes on the screen: across, and up from its point */
export const TAKES = [2 * HEAD + RIM, (STANDS + 1) * HEAD + RIM / 2];

export function drawPin(g, [x, y], number, { fill, rim, ink }) {
  const r = HEAD;
  const cy = y - r * STANDS;
  g.beginPath();
  g.moveTo(x, y);
  g.bezierCurveTo(x - r * 0.5, cy + r * 0.9, x - r, cy + r * 0.5, x - r, cy);
  g.arc(x, cy, r, Math.PI, 0);
  g.bezierCurveTo(x + r, cy + r * 0.5, x + r * 0.5, cy + r * 0.9, x, y);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = RIM;
  g.strokeStyle = rim;
  g.stroke();
  g.font = `800 ${LETTERS}px system-ui`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = ink;
  g.fillText(String(number), x, cy + 0.5);
}

/* Its picture, so many times as large as it is on the screen, `SHEET` across and up there, with its point at `POINT` */
const FINE = 5;
export const SHEET = [30, 34];
export const POINT = [15, 31];
export function pinPicture(number, dusk) {
  const c = Object.assign(document.createElement('canvas'), { width: SHEET[0] * FINE, height: SHEET[1] * FINE });
  const g = c.getContext('2d');
  g.scale(FINE, FINE);
  drawPin(g, POINT, number, LOOKS[dusk]);
  return c;
}
