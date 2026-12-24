/**
 * GET /api/admin/feedback (netlify/functions/admin-feedback.js): the open feedback and place reports for the admin.
 * Admin only; only listed fields, never a body, the token or GitHub's own error text.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const feedback = require("../netlify/functions/admin-feedback.js");

const ENV = { ADMIN_PASSWORD: "s3cret-pass", GITHUB_TOKEN: "ghp_secret_token", GITHUB_REPO: "owner/repo" };
const NAMES = [...Object.keys(ENV), "GH_TOKEN", "GITHUB_FINE_GRAINED_TOKEN", "GITHUB_PAT"];

async function withServer(env, fetchStub, run) {
  const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
  for (const n of NAMES) delete process.env[n];
  Object.assign(process.env, env);
  const realFetch = global.fetch;
  const realError = console.error;
  const logged = [];
  const calls = [];
  global.fetch = async (url, options) => { calls.push({ url: String(url), options }); return fetchStub(String(url)); };
  console.error = (line) => logged.push(String(line));
  try { return await run({ calls, logged }); } finally {
    global.fetch = realFetch;
    console.error = realError;
    for (const n of NAMES) { if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; }
  }
}

const get = (headers = { authorization: "Bearer s3cret-pass" }) => feedback.handler({ httpMethod: "GET", headers });
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const issue = (n, extra = {}) => ({
  number: n, title: `Feature request: ${n}`, body: "Reported location: 51.6, 0.1", labels: [{ name: "feature-request" }, { name: "user-report" }],
  created_at: "2026-12-01T10:00:00Z", comments: 2, html_url: `https://github.com/owner/repo/issues/${n}`, user: { login: "someone" }, ...extra,
});

test("feedback is for admins only and asks GitHub nothing for anyone else", async () => {
  await withServer(ENV, () => reply([]), async ({ calls }) => {
    assert.equal((await get({})).statusCode, 401);
    assert.equal((await get({ authorization: "Bearer wrong" })).statusCode, 401);
    assert.equal(calls.length, 0);
  });
});

test("open user reports come back newest first with only the listed fields, and no pull requests", async () => {
  await withServer(ENV, () => reply([issue(9, { labels: [{ name: "place-check" }, { name: "user-report" }] }), issue(8, { pull_request: {} }), issue(7), issue(6, { labels: [{ name: "feedback" }, { name: "user-report" }] })]), async ({ calls }) => {
    const res = await get();
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["Cache-Control"], "no-store");
    const body = JSON.parse(res.body);
    assert.deepEqual(body.items.map((i) => [i.number, i.kind]), [[9, "place-check"], [7, "feature-request"], [6, "feedback"]]);
    assert.deepEqual(Object.keys(body.items[0]).sort(), ["comments", "createdAt", "kind", "number", "title", "url"]);
    assert.equal(body.capped, false);
    assert.ok(!res.body.includes("51.6") && !res.body.includes("ghp_secret"));
    assert.match(calls[0].url, /repos\/owner\/repo\/issues\?labels=user-report&state=open&sort=created&direction=desc/);
  });
});

test("when there are more reports than are read, the answer says so", async () => {
  const full = Array.from({ length: 100 }, (_, i) => issue(i + 1));
  await withServer(ENV, () => reply(full), async ({ calls }) => {
    const body = JSON.parse((await get()).body);
    assert.equal(body.capped, true);
    assert.equal(body.items.length, 300);
    assert.equal(calls.length, 3);
  });
});

test("a GitHub failure or missing token gives a plain message, never the token or GitHub's words", async () => {
  for (const stub of [() => reply({ message: "Bad credentials ghp_secret_token" }, 401), () => { throw new Error("socket ghp_secret_token"); }]) {
    await withServer(ENV, stub, async () => {
      const res = await get();
      assert.equal(res.statusCode, 502);
      assert.deepEqual(JSON.parse(res.body), { error: "Could not load the feedback" });
    });
  }
  await withServer({ ADMIN_PASSWORD: "s3cret-pass" }, () => reply([]), async ({ calls }) => {
    assert.equal((await get()).statusCode, 503);
    assert.equal(calls.length, 0);
  });
});
