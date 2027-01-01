/* Whether the device keeps up. It is told of every frame, and once a move is over says if drawing should be made plainer.
   A phone in Low Power Mode shows 30 frames a second however little is drawn. So before a move is called slow, a few
   frames go by with nothing drawn, which shows how often this display can show one at all. */

/* ms a frame that still looks smooth, and how much longer than the display's own is */
const SMOOTH = 20;
const OVER = 1.3;
/* the first frames of a move carry the work of the tap that began it, and the slowest share of the rest are single stalls */
const FIRST = 3;
const STALLS = 0.2;
/* enough to go by: this many frames, or this much time on a phone that draws few. Kept from one move to the next until then */
const FRAMES = 24;
const TIME = 600;
const FEWEST = 4;
const MOST = 240;
/* the empty frames */
const EMPTY = 5;

export function keeper() {
  let was = 0;
  let begun = 0;
  let took = [];
  let empty = null;
  /* ms between the display's own frames, once that has been looked at */
  let display = 0;
  const sum = (all) => all.reduce((a, b) => a + b, 0);
  const usual = () => {
    const kept = [...took].sort((a, b) => a - b).slice(0, took.length - Math.ceil(took.length * STALLS));
    return sum(kept) / kept.length;
  };
  const slow = (ms) => ms > Math.max(SMOOTH, display * OVER);

  /* `t`: the frame's time. `busy`: something is on its way somewhere. `follows`: it was asked for in the frame before it,
     so the time since then is the time a frame takes. Says 'empty' when nothing should be drawn in this one, and 'slow'
     when the last moves were */
  return function frame(t, busy, follows) {
    const ms = follows ? Math.min(t - was, 250) : 0;
    was = t;
    if (busy) {
      empty = null;
      if (begun < FIRST) begun++;
      else if (ms > 0) took.push(ms);
      if (took.length > MOST) took.shift();
      return '';
    }
    begun = 0;
    if (!empty) {
      if (took.length < FEWEST || (took.length < FRAMES && sum(took) < TIME)) return '';
      const ms = usual();
      if (slow(ms)) empty = [];
      else {
        /* quicker than the display was: it has left Low Power Mode */
        if (ms < display * 0.75) display = 0;
        took = [];
      }
      return empty ? 'empty' : '';
    }
    if (ms > 0) empty.push(ms);
    if (empty.length < EMPTY) return 'empty';
    /* not the shortest, which can be a frame that was late catching up */
    display = empty.sort((a, b) => a - b)[1];
    empty = null;
    const found = slow(usual());
    took = [];
    return found ? 'slow' : '';
  };
}
