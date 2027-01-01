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

test("on a phone every town begins at the top of the map, and no painted building of it lies behind the panel or off the sides", () => {
  const stills = require("node:vm").runInNewContext(`${require("node:fs").readFileSync(require("node:path").join(__dirname, "../js/places-town-still.js"), "utf8")};({ box: placesTownStillBox, towns: PLACES_TOWN_STILLS })`);
  const towns = require("../data/towns.json").towns.map((t) => t.slug);
  /* the map above the sheet, on a small phone, a middling one and a large one */
  for (const [width, height, clear] of [[360, 740, 258], [390, 844, 310], [430, 932, 354]]) {
    const area = { x: 8, y: 8, w: width - 16, h: clear };
    for (const slug of towns) {
      const box = stills.box(slug, { width, height }, area);
      const picture = stills.towns[slug].phone;
      const [k, d] = [box.w / picture[0], box.h / picture[1]];
      const [left, land, right] = [box.x + box.land[0], box.y + box.land[1], box.x + box.land[2]];
      /* room for a pin, or for its tallest building, and no more */
      assert.ok(land - area.y < 45, `${slug} on ${width}: ${Math.round(land - area.y)}px of nothing over its land`);
      assert.ok(right - left <= area.w * 1.14 + 0.5, `${slug} on ${width} is nearer than its width allows`);
      const [l, , r, b] = picture.slice(9);
      assert.ok(box.x + l * k >= area.x && box.x + r * k <= area.x + area.w, `${slug} on ${width} has a painted building off the side`);
      assert.ok(box.y + b * d <= area.y + area.h + 0.5, `${slug} on ${width} has a painted building behind the panel`);
    }
  }
});

test("forest queues the far paintings even when a town asks for one before the queue reaches it, and upgrades in place", async () => {
  const { pictures } = await import("../places-map/src/pictures.js");
  const real = { fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap };
  const urls = [], uploads = [];
  globalThis.fetch = async (url) => { urls.push(url); return { ok: true, blob: async () => url }; };
  globalThis.createImageBitmap = async (url) => ({ width: 1, height: 1, url });
  try {
    const art = pictures({ R: { initTexture: (t) => uploads.push(t.image.url) }, base: "/", far: (id) => `/far/${id}.webp`, aniso: 1, turn: async () => {} });
    art.queue(["a", "b"], 1, true);
    await art.load(["b"]);
    const model = art.texture("b");
    assert.ok(urls.includes("/far/b.webp"));
    assert.ok(!urls.includes("/b.webp"));
    assert.ok(art.distant("b"));
    assert.equal(await art.normal("b"), true);
    assert.equal(art.texture("b"), model);
    assert.equal(model.image.url, "/b.webp");
    assert.ok(!art.distant("b"));
    assert.equal(await art.larger("b"), true);
    assert.equal(model.image.url, "/close/b.webp");
    assert.deepEqual(uploads.filter((u) => u.endsWith("/b.webp")), ["/far/b.webp", "/b.webp", "/close/b.webp"]);
  } finally { Object.assign(globalThis, real); }
});

test("direct town uses standard painting first; base-only offline and obsolete caches both keep a painting", async () => {
  const { pictures } = await import("../places-map/src/pictures.js");
  const real = { fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap };
  const urls = [], missing = new Set();
  globalThis.fetch = async (url) => { urls.push(url); return { ok: !missing.has(url), blob: async () => url }; };
  globalThis.createImageBitmap = async (url) => ({ width: 1, height: 1, url });
  try {
    const art = pictures({ R: { initTexture() {} }, base: "/", far: (id) => `/far/${id}.webp`, aniso: 1, turn: async () => {} });
    await art.load(["town"]);
    assert.deepEqual(urls, ["/town.webp"]);
    missing.add("/offline.webp");
    await art.load(["offline"]);
    assert.ok(art.distant("offline"));
    assert.equal(await art.normal("offline"), false);
    assert.equal(art.texture("offline").image.url, "/far/offline.webp");
    missing.add("/far/old.webp");
    art.queue(["old"], 1, true);
    await art.load(["old"]);
    assert.equal(art.texture("old").image.url, "/old.webp");
    assert.ok(!art.distant("old"));
  } finally { Object.assign(globalThis, real); }
});
