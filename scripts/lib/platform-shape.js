"use strict";
// The shape of a station's platform from its front, side and back pictures (scripts/platform-shapes.json), as faces for the 3D map.
// The front is the side that faces the track. It is a low deck with what stands on it as flat cut-outs of the pictures, so that an
// open canopy keeps its gaps: the front picture where the posts (or the wall) towards the track stand, the back picture where those
// away from it stand, the side picture across both ends, and a roof over the top. One plan does for them all.
//
// A face is [tone, x, y, d, u, v ...]: x along the line, y up, d out from the middle of the line, all in the units the line is drawn
// in at its full width (rails.js: a box platform there is 0.62 wide, 1.72 out, 0.3 high), so it narrows as the line does.

const round = (v) => Math.round(v * 10000) / 10000;
/* the deck's two edges out from the middle of the line, how high it is, and how near the middle anything over it may reach */
const [NEAR, FAR, DECK, REACH] = [1.28, 2.03, 0.3, 1.22];
/* how high it all is, unless the entry says: a little over a carriage (constants.js CAR, 1.3) */
const HIGH = 1.5;
/* about how long a platform is made: its picture is set end to end until it is */
const LONG = 7.5;
const SHADE = { front: 1, side: 0.86, back: 0.92, top: 0.82 };

/* `m`: deck (the row of the front picture that the deck's top is at), track ("left" or "right": the edge of the side picture that faces
   the track), edge [left, right] (the deck's columns there), front and back (the columns there that the front and back pictures stand
   at), roof [left, right] (the canopy's columns there), ends [left, right] (the columns of the front picture that the ends stand at),
   hipped { eave, ridge: [left, right], at } for a pitched roof, cap (a painted row of the front picture's top edge, for its flat roof,
   where chimneys stand above that), and high and copies where the usual do not do */
function platform(m, views, atlas) {
  const [front, side, back] = [views.front.box, views.side.box, views.back.box];
  const high = m.high || HIGH;
  const [top, base] = [front[1], front[3]];
  const unit = (high - DECK) / (m.deck - top);
  const wide = (front[2] - front[0]) * unit;
  const copies = m.copies || Math.max(1, Math.round(LONG / wide));
  const centre = (front[0] + front[2]) / 2;
  const uv = (view, px, py) => {
    const { box, at, scale } = views[view];
    const within = (v, a, b) => Math.max(a, Math.min(b, v));
    return [(at[0] + (within(px, box[0], box[2]) - box[0]) * scale) / atlas[0], (at[1] + (within(py, box[1], box[3]) - box[1]) * scale) / atlas[1]];
  };
  /* rows of a picture as heights: the deck's own foot to DECK, what stands on it above that */
  const height = (row, deck = m.deck, foot = base, head = top) => (row >= deck ? (DECK * (foot - row)) / (foot - deck) : DECK + ((high - DECK) * (deck - row)) / (deck - head));
  /* a column of the side picture as how far out from the line it is */
  const [at, far] = m.track === "left" ? m.edge : [m.edge[1], m.edge[0]];
  const out = (col) => Math.max(REACH, Math.min(FAR, NEAR + ((FAR - NEAR) * (col - at)) / (far - at)));
  /* the same rows on the side and back pictures, which are not always to the very same scale */
  const rowOn = (box, row) => box[1] + ((row - top) / (base - top)) * (box[3] - box[1]);
  const faces = [];
  const face = (tone, corners) => faces.push([tone, ...corners.flatMap(([x, y, d, t]) => [x, y, d, ...t].map(round))]);
  for (let k = 0; k < copies; k++) {
    const middle = (k - (copies - 1) / 2) * wide;
    const x = (px) => middle + (px - centre) * unit;
    const [l, r] = [x(front[0]), x(front[2])];
    /* a picture standing along the line, between two of its rows */
    const along = (view, tone, d, head, foot) => {
      const px = view === "front" ? [front[0], front[2]] : [back[2], back[0]];
      const row = (v) => (view === "front" ? v : rowOn(back, v));
      face(tone, [[l, height(head), d, uv(view, px[0], row(head))], [r, height(head), d, uv(view, px[1], row(head))], [r, height(foot), d, uv(view, px[1], row(foot))], [l, height(foot), d, uv(view, px[0], row(foot))]]);
    };
    along("front", SHADE.front, NEAR, m.deck, base);
    along("back", SHADE.back, FAR, m.deck, base);
    const eave = m.hipped ? m.hipped.eave : top;
    along("front", SHADE.front, out(m.front), eave, m.deck);
    along("back", SHADE.back, out(m.back), eave, m.deck);
    /* a flat top, painted with a strip of a picture's row stretched over it */
    const lid = (y, x0, x1, d0, d1, row) => face(SHADE.top, [[x0, y, d0, uv("front", centre - 40, row)], [x1, y, d0, uv("front", centre + 40, row)], [x1, y, d1, uv("front", centre + 40, row + 3)], [x0, y, d1, uv("front", centre - 40, row + 3)]]);
    lid(DECK, l, r, NEAR, FAR, m.deck + 2);
    const [near, away] = [out(m.roof[m.track === "left" ? 0 : 1]), out(m.roof[m.track === "left" ? 1 : 0])];
    if (m.hipped) {
      const ridge = (near + away) / 2;
      const [rl, rr] = m.hipped.ridge.map(x);
      for (const [view, tone, d] of [["front", SHADE.front, near], ["back", SHADE.back, away]]) {
        const [a, b] = view === "front" ? m.hipped.ridge : m.hipped.ridge.map((px) => back[0] + back[2] - px);
        const row = (v) => (view === "front" ? v : rowOn(back, v));
        const ends = view === "front" ? [front[0], front[2]] : [back[2], back[0]];
        face(tone, [[rl, high, ridge, uv(view, a, row(top))], [rr, high, ridge, uv(view, b, row(top))], [r, height(eave), d, uv(view, ends[1], row(eave))], [l, height(eave), d, uv(view, ends[0], row(eave))]]);
      }
      for (const [end, peak] of [[l, rl], [r, rr]])
        face(SHADE.side, [[peak, high, ridge, uv("side", m.hipped.at, side[1])], [peak, high, ridge, uv("side", m.hipped.at, side[1])], [end, height(eave), near, uv("side", m.roof[m.track === "left" ? 0 : 1], rowOn(side, eave))], [end, height(eave), away, uv("side", m.roof[m.track === "left" ? 1 : 0], rowOn(side, eave))]]);
    } else lid(high - 0.02, l, r, near, away, m.cap ?? top + 2);
    /* the ends: the whole of the side picture over the deck, turned so that its track edge is towards the track */
    for (const end of m.ends.map(x)) {
      const cols = m.track === "left" ? [side[0], side[2]] : [side[2], side[0]];
      const [d0, d1] = cols.map(out);
      const head = m.hipped ? rowOn(side, m.hipped.eave) : side[1];
      const y = m.hipped ? height(m.hipped.eave) : high;
      face(SHADE.side, [[end, y, d0, uv("side", cols[0], head)], [end, y, d1, uv("side", cols[1], head)], [end, DECK, d1, uv("side", cols[1], rowOn(side, m.deck))], [end, DECK, d0, uv("side", cols[0], rowOn(side, m.deck))]]);
    }
  }
  return { long: round(wide * copies), high: round(high), faces };
}

module.exports = { platform };
