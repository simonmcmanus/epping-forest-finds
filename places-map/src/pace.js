/* Sharing the main thread. The map is made in short pieces: turn() is awaited between them and, once a piece has run
   long enough, hands the page back before the next. Nothing is made while the page is busy with a move or a touch. */
const PIECE = 6;

/* the app went away (or the map did) while something was being made */
export const GONE = new Error('The 3D map has gone');

export function pacer({ busy, gone }) {
  const port = new MessageChannel();
  const waiting = [];
  port.port1.onmessage = () => waiting.shift()?.();
  const task = () =>
    new Promise((done) => {
      waiting.push(done);
      port.port2.postMessage(0);
    });
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  let from = performance.now();
  /* turn(true) always waits for the next frame: for one step that is heavy by itself, such as an upload */
  return async function turn(whole = false) {
    if (!whole && performance.now() - from < PIECE) return;
    if (whole) await frame();
    await task();
    while (!gone() && busy()) await new Promise((done) => setTimeout(done, 50));
    if (gone()) throw GONE;
    from = performance.now();
  };
}
