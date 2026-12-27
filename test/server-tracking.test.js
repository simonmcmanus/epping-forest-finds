/**
 * Local development (`node server.js`) runs the same tracking function as Netlify, falling back to
 * NDJSON files when there is no Blobs context, so the admin dashboard reads the same packed format
 * locally as it does in production.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tracking = require("../netlify/functions/lib/tracking-store.js");

const root = path.join(__dirname, "..");

async function startServer(env) {
  const child = spawn(process.execPath, ["server.js"], { cwd: root, env: { ...process.env, ...env, PORT: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  // Port 0: the server takes a free port and prints it, so two test files never collide.
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server did not start")), 10_000);
    let output = "";
    child.stdout.on("data", (chunk) => {
      const running = /running at http:\/\/localhost:(\d+)\n/.exec(output += chunk);
      if (running) { clearTimeout(timer); resolve(running[1]); }
    });
    child.on("exit", (code) => reject(new Error(`server exited ${code}`)));
  });
  return { base: `http://localhost:${port}`, stop: () => child.kill() };
}

test("locally, a posted batch is written to NDJSON files and read back through the admin endpoint", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ff-tracking-"));
  const server = await startServer({ TRACKING_DIR: dir, ADMIN_PASSWORD: "local-pw", NETLIFY: "", AWS_LAMBDA_FUNCTION_NAME: "" });
  try {
    const ts = new Date().toISOString();
    const posted = await fetch(`${server.base}/api/track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events: [{ type: "location", uid: "local-u1", ts, lat: 51.65, lng: 0.04, heading: 10 }] }),
    });
    assert.equal(posted.status, 200);
    assert.equal((await posted.json()).storage, "file-fallback");
    assert.ok(fs.readFileSync(path.join(dir, "location.ndjson"), "utf8").includes("local-u1"));

    assert.equal((await fetch(`${server.base}/api/admin/tracks`)).status, 401);
    const read = await fetch(`${server.base}/api/admin/tracks?days=1`, { headers: { Authorization: "Bearer local-pw" } });
    assert.equal(read.status, 200);
    const body = await read.json();
    assert.deepEqual(tracking.unpackEvents(body.locations).map((e) => [e.uid, e.lat, e.lng]), [["local-u1", 51.65, 0.04]]);
  } finally {
    server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("local file fallback path guard: a 24 hour window keeps an event 23 hours old and drops one 25 hours old", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ff-tracking-"));
  const H = 60 * 60 * 1000;
  const line = (uid, ago) => JSON.stringify({ type: "location", uid, ts: new Date(Date.now() - ago).toISOString(), lat: 51.65, lng: 0.04 });
  fs.writeFileSync(path.join(dir, "location.ndjson"), `${line("recent", 23 * H)}\n${line("stale", 25 * H)}\n`);
  const server = await startServer({ TRACKING_DIR: dir, ADMIN_PASSWORD: "local-pw", NETLIFY: "", AWS_LAMBDA_FUNCTION_NAME: "" });
  try {
    const read = await fetch(`${server.base}/api/admin/tracks?days=1`, { headers: { Authorization: "Bearer local-pw" } });
    const body = await read.json();
    assert.deepEqual(tracking.unpackEvents(body.locations).map((e) => e.uid), ["recent"]);
  } finally {
    server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
