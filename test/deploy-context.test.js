"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { communityStoreName, communityLocalDir } = require("../netlify/functions/lib/community-store");
const { photoStoreName } = require("../netlify/functions/lib/report-photo");
const { setDeployStamp } = require("../netlify/functions/lib/deploy-context");
const { reporterRef, refSecret } = require("../netlify/functions/lib/reporter-ref");

const SCRIPT = path.join(__dirname, "..", "scripts", "generate-deploy-context.js");

function isolated(fn) {
  return async () => {
    const saved = { CONTEXT: process.env.CONTEXT, BRANCH: process.env.BRANCH };
    delete process.env.CONTEXT;
    delete process.env.BRANCH;
    try { await fn(); } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
      setDeployStamp(null);
    }
  };
}

test("a production build stamp makes the live site use the production Community stores", isolated(() => {
  setDeployStamp({ production: true });
  assert.equal(communityStoreName(), "community");
  assert.equal(photoStoreName(), "report-photos");
  assert.ok(communityLocalDir().endsWith("production"));
}));

test("without a stamp, or with a false one, local and preview names stay branch scoped", isolated(() => {
  assert.equal(communityStoreName(), "community-dev");
  assert.equal(photoStoreName(), "report-photos-dev");
  setDeployStamp({ production: false });
  assert.equal(communityStoreName(), "community-dev");
  assert.equal(photoStoreName(), "report-photos-dev");
}));

test("a runtime production context still works without a stamp", isolated(() => {
  process.env.CONTEXT = "production";
  assert.equal(communityStoreName(), "community");
  assert.equal(photoStoreName(), "report-photos");
}));

test("an explicit preview environment never resolves to production because of the stamp", isolated(() => {
  setDeployStamp({ production: true });
  const env = { CONTEXT: "deploy-preview", BRANCH: "x" };
  assert.equal(communityStoreName(env), "community-x");
  assert.equal(photoStoreName(env), "report-photos-x");
  assert.ok(communityLocalDir(env).endsWith("x"));
}));

test("the build stamp reflects only the Netlify production context", () => {
  const { deployContextStamp } = require("../scripts/generate-deploy-context");
  assert.deepEqual(deployContextStamp({ CONTEXT: "production" }), { production: true });
  assert.deepEqual(deployContextStamp({ CONTEXT: "deploy-preview" }), { production: false });
  assert.deepEqual(deployContextStamp({}), { production: false });
});

test("the stamp script writes the flag file and prints one summary line", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-context-"));
  const out = path.join(dir, "stamp.json");
  try {
    const run = (context) => {
      const env = { ...process.env };
      delete env.CONTEXT;
      if (context) env.CONTEXT = context;
      return spawnSync(process.execPath, [SCRIPT, "--out", out], { env, encoding: "utf8" });
    };
    let result = run("production");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "Deploy context: production (production=true)\n");
    assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), { production: true });
    result = run("");
    assert.equal(result.stdout, "Deploy context: none (production=false)\n");
    assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), { production: false });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("resetting a named branch targets preview stores even when the build says production", isolated(() => {
  setDeployStamp({ production: true });
  const { resolveTarget } = require("../scripts/reset-community");
  const target = resolveTarget({ branch: "x", production: false, dataDir: null });
  assert.equal(target.production, false);
  assert.equal(target.community, "community-x");
  assert.equal(target.photos, "report-photos-x");
}));

// Live functions cannot see CONTEXT, so every production-only behaviour has to follow the build stamp.

test("the build stamp files the live site's usage events in the production store", isolated(() => {
  const track = require("../netlify/functions/track");
  assert.equal(track.getTrackingStoreName(), "tracking-dev");
  setDeployStamp({ production: true });
  assert.equal(track.getTrackingStoreName(), "tracking");
}));

test("the admin read says production on the live site, so the dashboard badge can", isolated(async () => {
  process.env.ADMIN_PASSWORD = "stamp-admin";
  delete require.cache[require.resolve("../netlify/functions/track")];
  const track = require("../netlify/functions/track");
  const empty = { async getJSON() { return null; }, async setJSON() {}, async delete() {}, async listKeys() { return []; } };
  track.setStore(empty);
  setDeployStamp({ production: true });
  try {
    const result = await track.handler({ httpMethod: "GET", headers: { authorization: "Bearer stamp-admin" }, queryStringParameters: { days: "1" } });
    const { meta } = JSON.parse(result.body);
    assert.equal(meta.context, "production");
    assert.equal(meta.storeName, "tracking");
  } finally {
    track.setStore(null);
    delete process.env.ADMIN_PASSWORD;
  }
}));

function memoryCommunityStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  const get = async (key) => (data.has(key) ? structuredClone(data.get(key)) : null);
  return {
    get,
    getStrict: get,
    async put(key, value) { data.set(key, structuredClone(value)); },
    async delete(key) { data.delete(key); },
    async putIfNew(key, value) { if (data.has(key)) return false; data.set(key, structuredClone(value)); return true; },
    async update(key, fn) { const next = await fn(await get(key)); data.set(key, structuredClone(next)); return next; },
    async list(prefix) { return [...data.keys()].filter((key) => key.startsWith(prefix)); },
  };
}

// Runs an endpoint against an in-memory community store and a recorded, stubbed GitHub.
async function withCommunityEndpoint(name, { store, env, stubs = [], reply = () => ({ number: 1, html_url: "https://github.com/x/y/issues/1" }) }, run) {
  const communityStore = require("../netlify/functions/lib/community-store");
  const endpoint = require.resolve(`../netlify/functions/${name}`);
  const patches = [[communityStore, "openStore", () => store], ...stubs];
  const originals = patches.map(([target, key]) => target[key]);
  const originalFetch = global.fetch;
  const savedEnv = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const calls = [];
  Object.assign(process.env, env);
  patches.forEach(([target, key, value]) => { target[key] = value; });
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET" });
    return { ok: true, status: 200, json: async () => reply(String(url)) };
  };
  delete require.cache[endpoint];
  try {
    await run(require(endpoint).handler, calls);
  } finally {
    patches.forEach(([target, key], i) => { target[key] = originals[i]; });
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    delete require.cache[endpoint];
  }
}

test("on the live site a data deletion request redacts the person's public issues", isolated(async () => {
  setDeployStamp({ production: true });
  const deviceId = "phone-device-a1_padpadpadpadpadpadpadpad";
  const store = memoryCommunityStore({ [`issues/${deviceId}/42`]: { ts: 1 } });
  const env = { ADMIN_PASSWORD: "stamp-admin", GITHUB_TOKEN: "t" };
  const reply = (url) => (url.includes("/comments") ? [] : { body: `- Reporter ref: reporter-ref:${reporterRef(deviceId, refSecret(env))}` });
  await withCommunityEndpoint("community-delete", { store, env, reply }, async (handler, calls) => {
    const result = await handler({ httpMethod: "POST", headers: { authorization: "Bearer stamp-admin" }, body: JSON.stringify({ deviceId, confirm: "delete", redactIssues: true }) });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(JSON.parse(result.body).issues.redacted, [42]);
    assert.ok(calls.some((call) => call.method === "PATCH" && call.url.endsWith("/issues/42")));
  });
}));

for (const name of ["community-rebuild", "community-rebuild-scheduled"]) {
  for (const [title, stamp, flag, files] of [
    ["files no conflict issue unless switched on", true, "", false],
    ["files an issue for a tree with conflicting reports once switched on", true, "1", true],
    ["never files a conflict issue off the live site", false, "1", false],
  ]) {
    test(`${name} ${title}`, isolated(async () => {
      setDeployStamp({ production: stamp });
      const computedLib = require("../netlify/functions/lib/community-computed");
      const computed = { reportCount: 2, overlay: {}, conflictDetails: [{ target: "tree:5", counts: {} }] };
      const store = memoryCommunityStore();
      const env = { ADMIN_PASSWORD: "stamp-admin", GITHUB_TOKEN: "t", COMMUNITY_CONFLICT_ISSUES: flag };
      await withCommunityEndpoint(name, { store, env, stubs: [[computedLib, "rebuildComputed", async () => computed]] }, async (handler, calls) => {
        const result = await handler({ httpMethod: "POST", headers: { authorization: "Bearer stamp-admin" } });
        assert.equal(calls.some((call) => call.method === "POST" && call.url.endsWith("/issues")), files);
        assert.equal(JSON.parse(result.body).escalated.skipped, files ? undefined : "off");
      });
    }));
  }
}

test("on the live site an old community snapshot is served rather than rebuilt inside a request", isolated(async () => {
  setDeployStamp({ production: true });
  const { loadComputed } = require("../netlify/functions/lib/community-computed");
  const store = memoryCommunityStore({ computed: { generatedAt: Date.now() - 6 * 60 * 60 * 1000, overlay: { "tree:1": { s: "verified" } } } });
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(Object.keys((await loadComputed(store)).overlay), ["tree:1"]);
  } finally {
    console.warn = warn;
  }
}));
