"use strict";

// The deployed store against the real @netlify/blobs client, with fetch stubbed (no network). The store fakes used
// elsewhere create atomically by construction, so only this shows that the condition really reaches the service.

// Read when the client loads: retries of a 500 wait 1 ms instead of 5 s.
process.env.NODE_ENV = "test";

const test = require("node:test");
const assert = require("node:assert");
const { openStore } = require("../netlify/functions/lib/community-store");

test("creating a record that already exists is refused: the create is conditional, and a 412 reads as false", async () => {
  const savedFetch = global.fetch;
  const savedContext = process.env.NETLIFY_BLOBS_CONTEXT;
  const stored = new Map();
  const writes = [];
  global.fetch = async (url, options) => {
    const key = new URL(url).pathname;
    const headers = new Headers(options.headers);
    if (String(options.method).toLowerCase() === "put") {
      writes.push(headers);
      if (headers.get("if-none-match") === "*" && stored.has(key)) return new Response(null, { status: 412 });
      stored.set(key, await new Response(options.body).text());
      return new Response(null, { status: 200, headers: { etag: "e1" } });
    }
    return stored.has(key) ? new Response(stored.get(key), { status: 200 }) : new Response(null, { status: 404 });
  };
  try {
    const blobs = Buffer.from(JSON.stringify({ url: "https://blobs.invalid", token: "test-token" })).toString("base64");
    const store = openStore({ blobs, headers: { "x-nf-site-id": "site-1", "x-nf-deploy-id": "deploy-1" } });
    assert.strictEqual(await store.putIfNew("reports/one", { n: 1 }), true);
    assert.strictEqual(await store.putIfNew("reports/one", { n: 2 }), false);
    assert.deepStrictEqual(writes.map((h) => h.get("if-none-match")), ["*", "*"]);
    assert.deepStrictEqual(await store.get("reports/one"), { n: 1 }, "the first value stays and reads back as JSON");
  } finally {
    global.fetch = savedFetch;
    if (savedContext === undefined) delete process.env.NETLIFY_BLOBS_CONTEXT;
    else process.env.NETLIFY_BLOBS_CONTEXT = savedContext;
  }
});

test("a create that the service refuses or fails throws, so a record that was never written never reads as created", async () => {
  const savedFetch = global.fetch;
  const savedContext = process.env.NETLIFY_BLOBS_CONTEXT;
  let status;
  // The client keeps the fetch it was built with, so the stub goes in before the store is opened.
  global.fetch = async () => new Response(null, { status });
  try {
    const blobs = Buffer.from(JSON.stringify({ url: "https://blobs.invalid", token: "test-token" })).toString("base64");
    const store = openStore({ blobs, headers: { "x-nf-site-id": "site-1", "x-nf-deploy-id": "deploy-1" } });
    for (status of [500, 403]) {
      await assert.rejects(store.putIfNew("reports/one", { n: 1 }), /reports\/one/, `a ${status} must not read as a result`);
    }
  } finally {
    global.fetch = savedFetch;
    if (savedContext === undefined) delete process.env.NETLIFY_BLOBS_CONTEXT;
    else process.env.NETLIFY_BLOBS_CONTEXT = savedContext;
  }
});
