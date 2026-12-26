const test = require("node:test");
const assert = require("node:assert/strict");

test("a picture given back while its small size is on the way is not put on the graphics card again", async () => {
  const { pictures } = await import("../places-map/src/pictures.js");
  const held = [];
  const real = { fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap };
  globalThis.fetch = (url) => new Promise((answer) => held.push(() => answer({ ok: true, blob: async () => url })));
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  try {
    let uploads = 0;
    const art = pictures({ R: { initTexture: () => (uploads += 1) }, base: "/", aniso: 1, turn: async () => {} });
    const arrive = async (run) => {
      await new Promise(setImmediate);
      held.shift()();
      await run;
      await new Promise(setImmediate);
    };
    await arrive(art.load(["a"]));
    await arrive(art.larger("a"));
    assert.equal(uploads, 2);
    art.usual("a");
    art.drop("a");
    await arrive();
    assert.equal(uploads, 2);
  } finally {
    Object.assign(globalThis, real);
  }
});
