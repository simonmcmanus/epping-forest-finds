/* Sharing the main thread. The map is made in short pieces: turn() is awaited between them and, once a piece has run
   long enough, hands the page back before the next. Nothing is made while the page is busy with a move or a touch. */
const PIECE = 6;
/* What a move is waiting for is made during it, one piece after each frame has been drawn: until this far into the frame,
   and never less than the second of these */
const WITHIN = [11, 2.5];

/* the app went away (or the map did) while something was being made */
export const GONE = new Error('The 3D map has gone');

/* `busy`: nothing is made now, and `along`: it is, but only as turn.along has it */
export function pacer({ busy, along = () => false, gone }) {
  const port = new MessageChannel();
  const waiting = [];
  port.port1.onmessage = () => waiting.shift()?.();
  const task = () =>
    new Promise((done) => {
      waiting.push(done);
      port.port2.postMessage(0);
    });
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  let until = 0;
  let from = performance.now();
  /* turn(true) always waits for the next frame: for one step that is heavy by itself, such as an upload */
  async function turn(whole = false) {
    if (along()) return turn.along(whole);
    if (!whole && performance.now() - from < PIECE) return;
    if (whole) await frame();
    await task();
    while (!gone() && busy() && !along()) await new Promise((done) => setTimeout(done, 50));
    if (gone()) throw GONE;
    from = performance.now();
  }
  /* `least`: never less than this, for when hardly anything moves yet */
  turn.along = async (whole = false, least = WITHIN[1]) => {
    if (!busy() && !along()) return turn(whole);
    if (!whole && performance.now() < until) return;
    const at = await frame();
    await task();
    if (gone()) throw GONE;
    from = performance.now();
    until = Math.max(at + WITHIN[0], from + least);
  };
  return turn;
}
