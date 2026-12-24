"use strict";

// Shared records (daily counts, a device's report log, the paid-coin ledger) are changed by many requests at once.
// These drive openStore with the real @netlify/blobs client against a stand-in for the Blobs service.
process.env.NODE_ENV = "test"; // the client's own retry delay, read when it loads

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { openStore } = require("../netlify/functions/lib/community-store");
const report = require("../netlify/functions/community-report.js");
const { writeTombstones, loadIgnoredDevices } = require("../netlify/functions/lib/community-coins");
const { deleteCommunityData } = require("../netlify/functions/lib/community-delete");

const EDGE = "https://edge.blobs.test";
const UNCACHED = "https://uncached.blobs.test";
const FAST = { baseDelayMs: 1 };

// Conditions are honoured and the etag comes from the content, so a write of exactly what is already there is
// accepted whatever its condition. With `stale`, the edge URL keeps serving the first version of a key and lists none.
function service({ stale = false, putStatus = null } = {}) {
  const current = new Map();
  const first = new Map();
  const reads = [];
  const puts = [];
  const fetch = async (input, { method, headers = {}, body } = {}) => {
    const url = new URL(input);
    const key = url.pathname;
    await new Promise((resolve) => setImmediate(resolve));
    if (method === "get") {
      reads.push(url.origin);
      const prefix = url.searchParams.get("prefix");
      if (prefix !== null) {
        const root = `${url.pathname}/`;
        const listed = stale && url.origin === EDGE ? [] : [...current.keys()].filter((k) => k.startsWith(root + prefix));
        return Response.json({ blobs: listed.map((k) => ({ key: k.slice(root.length), etag: current.get(k).etag })) });
      }
      const held = (stale && url.origin === EDGE ? first : current).get(key);
      return held ? new Response(held.body, { status: 200, headers: { etag: held.etag } }) : new Response(null, { status: 404 });
    }
    assert.equal(method, "put");
    puts.push(key);
    if (putStatus) return new Response(null, { status: putStatus });
    const held = current.get(key);
    const etag = `"${crypto.createHash("md5").update(body).digest("hex")}"`;
    const refused = (headers["if-match"] && (!held || held.etag !== headers["if-match"])) || (headers["if-none-match"] === "*" && held);
    if (refused && !(held && held.etag === etag)) return new Response(null, { status: 412 });
    current.set(key, { body: String(body), etag });
    if (!first.has(key)) first.set(key, current.get(key));
    return new Response(null, { status: 200, headers: { etag } });
  };
  const stored = (name) => {
    const found = [...current].find(([key]) => key.endsWith(`/${name}`));
    return found ? JSON.parse(found[1].body) : null;
  };
  return { fetch, reads, puts, stored };
}

// Runs `fn` with the store as a Lambda-compat function (event.blobs) or an environment-configured one gets it.
async function withStore(options, fn, { uncached = true, fromEnvironment = false } = {}) {
  const fake = service(options);
  const realFetch = globalThis.fetch;
  const saved = { context: process.env.NETLIFY_BLOBS_CONTEXT, netlify: process.env.NETLIFY };
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64");
  globalThis.fetch = fake.fetch;
  try {
    let event = { headers: { "X-NF-Deploy-ID": "deploy1", "X-NF-Site-ID": "site1" }, blobs: encode({ url: EDGE, token: "t", ...(uncached ? { url_uncached: UNCACHED } : {}) }) };
    if (fromEnvironment) {
      process.env.NETLIFY = "true";
      process.env.NETLIFY_BLOBS_CONTEXT = encode({ edgeURL: EDGE, siteID: "site1", token: "t", ...(uncached ? { uncachedEdgeURL: UNCACHED } : {}) });
      event = {};
    }
    await fn(openStore(event), fake, event);
  } finally {
    globalThis.fetch = realFetch;
    for (const [name, value] of [["NETLIFY_BLOBS_CONTEXT", saved.context], ["NETLIFY", saved.netlify]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

const increment = (current) => ({ n: ((current && current.n) || 0) + 1 });
// Fewer writers than attempts: a writer is only ever beaten once by each of the others.
const together = (store, count) => Promise.all(Array.from({ length: count }, () => store.update("count", increment, FAST)));

test("changes made to one record at the same moment are all kept", async () => {
  await withStore({}, async (store) => {
    const results = await together(store, 8);
    assert.deepEqual(await store.get("count"), { n: 8 });
    assert.deepEqual(results.map((r) => r.n).sort(), [1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

test("two writers arriving at the same next value both count", async () => {
  await withStore({}, async (store) => {
    await together(store, 2); // on a new record
    await together(store, 2); // and on an existing one
    assert.deepEqual(await store.get("count"), { n: 4 });
  });
});

for (const fromEnvironment of [false, true]) {
  test(`a change builds on the latest record even while ordinary reads lag (${fromEnvironment ? "environment" : "request"} configuration)`, async () => {
    await withStore({ stale: true }, async (store, fake) => {
      await store.update("count", increment, FAST);
      await store.update("count", increment, FAST);
      assert.deepEqual(await store.update("count", increment, FAST), { n: 3 });
      assert.ok(fake.reads.every((origin) => origin === UNCACHED), "update reads the uncached copy");
    }, { fromEnvironment });
  });

  test(`without an uncached address changes still save and none are lost (${fromEnvironment ? "environment" : "request"} configuration)`, async () => {
    await withStore({}, async (store, fake) => {
      await together(store, 4);
      assert.deepEqual(await store.get("count"), { n: 4 });
      assert.ok(fake.reads.every((origin) => origin === EDGE));
    }, { uncached: false, fromEnvironment });
  });
}

// The limit of the case above: with only lagging reads, a change cannot be made safely, so it fails.
test("without an uncached address and with lagging reads a change fails rather than overwriting a newer one", async () => {
  await withStore({ stale: true }, async (store, fake) => {
    await store.update("count", increment, FAST);
    await store.update("count", increment, FAST); // the first version is still the current one
    const before = fake.puts.length;
    await assert.rejects(store.update("count", increment, FAST), /could not update count: too much contention/);
    assert.equal(fake.puts.length - before, 10, "every attempt was refused");
    assert.deepEqual(fake.stored("count"), { n: 2 });
  }, { uncached: false });
});

for (const fromEnvironment of [false, true]) {
  test(`a data deletion just made is honoured while ordinary reads lag (${fromEnvironment ? "environment" : "request"} configuration)`, async () => {
    await withStore({ stale: true }, async (store) => {
      const now = Date.now();
      await writeTombstones(store, [DEVICE], now - 60 * 60 * 1000);
      await writeTombstones(store, [DEVICE], now);
      assert.deepEqual([...await loadIgnoredDevices(store, now)], [DEVICE]);
    }, { fromEnvironment });
  });
}

for (const status of [403, 404]) {
  test(`a write the service refuses with ${status} is reported as a failure, not a success`, async () => {
    await withStore({ putStatus: status }, async (store) => {
      await assert.rejects(store.update("count", increment, FAST), /could not update count/);
      assert.equal(await store.get("count"), null);
    });
  });
}

test("a write the service will not take fails at once instead of being tried again", async () => {
  await withStore({ putStatus: 403 }, async (store, fake) => {
    await assert.rejects(store.update("count", increment, FAST), (error) => !/contention/.test(error.message));
    assert.equal(fake.puts.length, 1);
  });
});

test("filing a report keeps an entry just added to the reporter's own log", async () => {
  const endpoint = require("../netlify/functions/report-missing-data.js");
  const savedToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "test-token";
  endpoint.setRateLimitStore(memoryStore());
  try {
    await withStore({ stale: true }, async (store, fake, event) => {
      const append = (id) => store.update(`mine/${DEVICE}`, (current) => [...(current || []), { id }], FAST);
      await append("earlier");
      await append("just-added");
      globalThis.fetch = (input, options) => String(input).startsWith("https://api.github.com/")
        ? Promise.resolve(new Response(JSON.stringify({ number: 7, html_url: "https://github.test/7" }), { status: 201 }))
        : fake.fetch(input, options);
      const response = await endpoint.handler({ ...event, httpMethod: "POST", body: JSON.stringify({ details: "A bench is missing", deviceId: DEVICE }) });
      assert.equal(response.statusCode, 200);
      const log = await store.update(`mine/${DEVICE}`, (current) => current, FAST);
      assert.deepEqual(log.map((entry) => entry.issue || entry.id), ["earlier", "just-added", 7]);
    });
  } finally {
    endpoint.setRateLimitStore(null);
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = savedToken;
  }
});

const DEVICE = "device-0001_padpadpadpadpadpadpadpad";

function memoryStore() {
  const data = new Map();
  const copy = (value) => JSON.parse(JSON.stringify(value));
  return {
    data,
    async get(key) { return data.has(key) ? copy(data.get(key)) : null; },
    async put(key, value) { data.set(key, copy(value)); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}

test("an accepted report stays accepted and is logged when its daily count cannot be saved", async () => {
  const store = memoryStore();
  store.update = async (key, fn) => {
    if (!key.startsWith("mine/")) throw new Error(`could not update ${key}: too much contention`);
    store.data.set(key, await fn(await store.get(key)));
  };
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  report.setStore(store);
  try {
    const response = await report.handler({
      httpMethod: "POST",
      headers: { "x-nf-client-connection-ip": "203.0.113.1" },
      body: JSON.stringify({ id: "cap-report-0001", deviceId: DEVICE, kind: "tree", target: "tree:42", status: "VERIFIED", targetLat: 51.65, targetLon: 0.04, lat: 51.65, lon: 0.04, accuracy: 8 }),
    });
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).ok, true);
    assert.deepEqual(store.data.get(`mine/${DEVICE}`).map((m) => m.id), ["cap-report-0001"]);
    assert.ok(warnings.length, "the failure is logged");
    assert.ok(warnings.every((line) => !line.includes(DEVICE)), "without the device id");
  } finally {
    console.warn = realWarn;
    report.setStore(null);
  }
});

test("deleting a person's data counts their coins once when the ledger change is applied again", async () => {
  const store = memoryStore();
  store.data.set("paid-coins", { entries: [{ d: DEVICE, k: "verify|tree:1", p: 1 }, { d: DEVICE, k: "verify|tree:2", p: 1 }] });
  // The write lands but goes unacknowledged, so the change runs again on what it already saved.
  store.update = async (key, fn) => {
    store.data.set(key, await fn(await store.get(key)));
    store.data.set(key, await fn(await store.get(key)));
    return store.get(key);
  };
  const summary = await deleteCommunityData(store, { deviceId: DEVICE });
  assert.equal(summary.coins, 2);
});
