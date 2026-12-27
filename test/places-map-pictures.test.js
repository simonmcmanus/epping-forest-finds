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

test("a picture given up as too slow has its request stopped, and one that still comes is let go", async (t) => {
  const { pictures } = await import("../places-map/src/pictures.js");
  const real = { fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap };
  let now = 0, asked = null, decoded = null, closed = 0;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => now);
  globalThis.fetch = async (url, options) => {
    asked = options?.signal;
    return { ok: true, blob: async () => url };
  };
  // the picture has arrived, and is still being decoded when it is given up
  globalThis.createImageBitmap = () => new Promise((done) => (decoded = () => done({ close: () => (closed += 1) })));
  try {
    const art = pictures({ R: {}, base: "/", aniso: 1, turn: async () => {} });
    const loading = assert.rejects(art.load(["a"]), /too slow/);
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    now = 61000;
    t.mock.timers.tick(61000);
    await loading;
    assert.ok(asked?.aborted, "the request is still open");
    decoded();
    await new Promise(setImmediate);
    assert.equal(closed, 1, "the late picture is held for ever");
  } finally {
    Object.assign(globalThis, real);
  }
});
