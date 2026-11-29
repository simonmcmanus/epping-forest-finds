"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const position = require("../netlify/functions/community-position");
const { deleteCommunityData } = require("../netlify/functions/lib/community-delete");

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}

const TREE = { lat: 51.6, lon: 0.0 };
// One degree of latitude is about 111,195 m, so 0.00005 degrees is about 5.6 m and 0.00011 about 12.2 m.
const body = (over = {}) => ({
  id: "sample-0001", deviceId: "device-aaaa-0001", target: "tree:42",
  targetLat: TREE.lat, targetLon: TREE.lon, lat: TREE.lat + 0.00005, lon: TREE.lon, accuracy: 5, ...over,
});
const post = (b) => position.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify(b) });

const positionKeys = (store) => [...store.data.keys()].filter((k) => k.startsWith("positions/"));

async function withStore(run) {
  const store = memoryStore();
  position.setStore(store);
  try { return await run(store); } finally { position.setStore(null); }
}

test("a close, accurate sample is stored once per device per tree", () => withStore(async (store) => {
  const res = await post(body());
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { ok: true });
  const saved = store.data.get("positions/device-aaaa-0001/tree:42");
  assert.equal(saved.accuracy, 5);
  assert.equal(saved.lat, TREE.lat + 0.00005);
}));

test("a sample with poor or missing accuracy is refused", () => withStore(async (store) => {
  for (const accuracy of [31, 0, NaN, null, "5", -1]) {
    const res = await post(body({ accuracy }));
    assert.equal(res.statusCode, 400, String(accuracy));
    assert.equal(typeof JSON.parse(res.body).error, "string");
  }
  assert.equal((await post(body({ accuracy: 30 }))).statusCode, 200);
  assert.equal(positionKeys(store).length, 1);
}));

test("a sample taken about 12 m from the tree is refused", () => withStore(async (store) => {
  const res = await post(body({ lat: TREE.lat + 0.00011 }));
  assert.equal(res.statusCode, 400);
  assert.equal(positionKeys(store).length, 0);
}));

test("a sample missing its id, device or tree, or naming a path, is refused", () => withStore(async (store) => {
  for (const over of [{ id: undefined }, { deviceId: "" }, { target: undefined }, { target: "  " }, { target: "a/b" }, { lat: 120 }, { targetLon: NaN }]) {
    assert.equal((await post(body(over))).statusCode, 400, JSON.stringify(over));
  }
  assert.equal(positionKeys(store).length, 0);
}));

test("a sample for anything but a tree key is refused", () => withStore(async (store) => {
  for (const target of ["place:some-pub", "x", "tree:with space", "tree:"]) {
    assert.equal((await post(body({ target }))).statusCode, 400, target);
  }
  assert.equal(positionKeys(store).length, 0);
}));

test("only POST is accepted", () => withStore(async () => {
  const res = await position.handler({ httpMethod: "GET", headers: {} });
  assert.equal(res.statusCode, 405);
  assert.deepEqual(JSON.parse(res.body), { error: "POST only" });
}));

test("a second sample from the same device for the same tree overwrites the first", () => withStore(async (store) => {
  await post(body({ accuracy: 8 }));
  await post(body({ id: "sample-0002", accuracy: 3 }));
  const keys = [...store.data.keys()].filter((k) => k.startsWith("positions/"));
  assert.deepEqual(keys, ["positions/device-aaaa-0001/tree:42"]);
  assert.equal(store.data.get(keys[0]).accuracy, 3);
}));

test("two devices make two samples and nothing is scored or reported", () => withStore(async (store) => {
  await post(body());
  await post(body({ id: "sample-0003", deviceId: "device-bbbb-0002" }));
  const keys = [...store.data.keys()].sort();
  assert.deepEqual(keys.filter((k) => k.startsWith("positions/")), ["positions/device-aaaa-0001/tree:42", "positions/device-bbbb-0002/tree:42"]);
  assert.ok(keys.every((k) => !k.startsWith("reports/") && !k.startsWith("mine/") && !k.startsWith("devices/") && !k.startsWith("scores/")), keys.join());
}));

test("deleting a device's data removes its position samples and keeps other devices' samples", async () => {
  const store = memoryStore({
    "positions/device-aaaa-0001/tree-42": { target: "tree-42" },
    "positions/device-aaaa-0001/tree-43": { target: "tree-43" },
    "positions/device-bbbb-0002/tree-42": { target: "tree-42" },
  });
  const summary = await deleteCommunityData(store, { deviceId: "device-aaaa-0001" });
  assert.equal(summary.positions, 2);
  assert.deepEqual([...store.data.keys()].filter((k) => k.startsWith("positions/")), ["positions/device-bbbb-0002/tree-42"]);
  const again = await deleteCommunityData(store, { deviceId: "device-aaaa-0001" });
  assert.equal(again.positions, 0);
});
