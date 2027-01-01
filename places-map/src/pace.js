/* Sharing the main thread. The map is made in short pieces: turn() is awaited between them and, once a piece has run
   long enough, hands the page back before the next. Nothing is made while the page is busy with a move or a touch. */
const PIECE = 6;
/* While there is only a still picture to see, a piece can be longer, and no step waits for the next frame: what moves then is moved
   by the browser itself, and a tap still gets in between two pieces */
const HASTE = 12;
/* What a move is waiting for is made during it, one piece after each frame has been drawn: until this far into the frame,
   and never less than the second of these */
const WITHIN = [11, 2.5];

/* the app went away (or the map did) while something was being made */
export const GONE = new Error('The 3D map has gone');

/* `busy`: nothing is made now, `along`: it is, but only as turn.along has it, and `haste`: the reader waits for it at a still picture */
export function pacer({ busy, along = () => false, haste = () => false, gone }) {
  const port = new MessageChannel();
  const waiting = [];
  port.port1.onmessage = () => waiting.shift()?.();
  let closed = false;
  const task = () =>
    new Promise((done) => {
      if (closed) return done();
      waiting.push(done);
      port.port2.postMessage(0);
    });
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  let until = 0;
  let from = performance.now();
  /* turn(true) always waits for the next frame: for one step that is heavy by itself, such as an upload. `wanted`: a move has
     begun to wait for this, so it no longer waits for the move to be over */
  async function turn(whole = false, wanted = () => false) {
    if (along()) return turn.along(whole);
    const quick = haste();
    if ((!whole || quick) && performance.now() - from < (quick ? HASTE : PIECE)) return;
    if (whole && !quick) await frame();
    await task();
    while (!gone() && busy() && !along() && !wanted()) await new Promise((done) => setTimeout(done, 50));
    if (gone()) throw GONE;
    from = performance.now();
  }
  /* `least`: never less than this, for when hardly anything moves yet */
  turn.along = async (whole = false, least = WITHIN[1]) => {
    /* (a finger that comes down meanwhile does not hold it up: who asks for it here wants it during a move) */
    if (!busy() && !along()) return turn(whole, () => true);
    if (!whole && performance.now() < until) return;
    const at = await frame();
    await task();
    if (gone()) throw GONE;
    from = performance.now();
    until = Math.max(at + WITHIN[0], from + least);
  };
  /* A channel with a listener is never let go by itself, and it holds all of the map through `busy` and `gone`. Whoever
     waits goes on, to find the map gone */
  turn.close = () => {
    closed = true;
    port.port1.close();
    port.port2.close();
    for (const done of waiting.splice(0)) done();
  };
  return turn;
}
