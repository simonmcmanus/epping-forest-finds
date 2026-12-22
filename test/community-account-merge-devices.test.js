/**
 * A device is never stranded by an account merge (lib/community-account.js).
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const account = require("../netlify/functions/lib/community-account.js");

function memoryStore() {
  const data = new Map();
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async delete(key) { data.delete(key); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

const FIRST = { sub: "auth0|first" };
const SECOND = { sub: "google|second" };
const OTHER = { sub: "other|person" };
const keyOf = (s) => account.accountKey(s.sub);
const merge = (store) => account.mergeAccounts(store, keyOf(SECOND), keyOf(FIRST));
const DEV = (n) => `device-${n}`.padEnd(24, "x");
const sorted = (list) => [...list].sort();

test("a device linked through the old key as a merge runs is visible to the survivor and can link again", async () => {
  const store = memoryStore();
  await account.linkDevice(store, keyOf(SECOND), DEV(1));
  // The merge lists the markers, then another device links via the old key before the alias is written.
  const realList = store.list.bind(store);
  let injected = false;
  store.list = async (prefix) => {
    const keys = await realList(prefix);
    if (!injected && prefix === `accountdevices/${keyOf(SECOND)}/`) {
      injected = true;
      await account.linkDevice(store, keyOf(SECOND), DEV(2));
    }
    return keys;
  };
  await merge(store);
  assert.deepEqual(sorted(await account.devicesOfAccount(store, FIRST)), [DEV(1), DEV(2)]);
  assert.deepEqual(sorted(await account.devicesOfAccount(store, SECOND)), [DEV(1), DEV(2)]);
  assert.deepEqual(await account.linkDevice(store, keyOf(FIRST), DEV(2)), { ok: true });
  assert.equal((await account.linkDevice(store, keyOf(OTHER), DEV(2))).status, 409);
});

test("a crash between the merge's two writes is repaired by reading the devices", async () => {
  const store = memoryStore();
  await account.linkDevice(store, keyOf(SECOND), DEV(1));
  const realPut = store.put.bind(store);
  store.put = async (key, value) => {
    if (key.startsWith(`accountdevices/${keyOf(FIRST)}/`)) throw new Error("crash");
    return realPut(key, value);
  };
  await assert.rejects(merge(store));
  store.put = realPut;
  assert.deepEqual(await account.devicesOfAccount(store, FIRST), [DEV(1)]);
});

test("a crash between the merge's two writes is repaired by retrying the merge", async () => {
  const store = memoryStore();
  await account.linkDevice(store, keyOf(SECOND), DEV(1));
  const realPut = store.put.bind(store);
  store.put = async (key, value) => {
    if (key.startsWith(`accountdevices/${keyOf(FIRST)}/`)) throw new Error("crash");
    return realPut(key, value);
  };
  await assert.rejects(merge(store));
  store.put = realPut;
  await merge(store);
  assert.deepEqual(await store.list(`accountdevices/${keyOf(FIRST)}/`), [`accountdevices/${keyOf(FIRST)}/${DEV(1)}`]);
  assert.deepEqual(await account.devicesOfAccount(store, FIRST), [DEV(1)]);
});

test("a retried merge after the alias exists still picks up a late old-key device", async () => {
  const store = memoryStore();
  await merge(store);
  await store.put(`devicelink/${DEV(3)}`, { account: keyOf(SECOND) });
  await store.put(`accountdevices/${keyOf(SECOND)}/${DEV(3)}`, { at: 1 });
  await merge(store);
  assert.deepEqual(await account.devicesOfAccount(store, FIRST), [DEV(3)]);
});

test("unrelated accounts' devices are never exposed", async () => {
  const store = memoryStore();
  await account.linkDevice(store, keyOf(SECOND), DEV(1));
  await account.linkDevice(store, keyOf(OTHER), DEV(9));
  await merge(store);
  assert.deepEqual(await account.devicesOfAccount(store, FIRST), [DEV(1)]);
  assert.deepEqual(await account.devicesOfAccount(store, OTHER), [DEV(9)]);
  assert.deepEqual(await account.devicesForRequest(store, DEV(9), FIRST), [DEV(1)]);
  assert.deepEqual(await account.devicesForRequest(store, DEV(1), OTHER), [DEV(9)]);
  // A stray marker for another account's device under the merged-away key exposes nothing.
  await store.put(`accountdevices/${keyOf(SECOND)}/${DEV(9)}`, { at: 1 });
  assert.deepEqual(await account.devicesOfAccount(store, FIRST), [DEV(1)]);
  assert.deepEqual(await account.devicesOfAccount(store, OTHER), [DEV(9)]);
});
