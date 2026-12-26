/**
 * Local development server (server.js) serves only files inside the site it runs in. It is started on a
 * scratch site with a sibling folder whose name begins the same way, the case a plain prefix check gets wrong.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.join(__dirname, "..");

async function startServer(cwd) {
  const child = spawn(process.execPath, [path.join(root, "server.js")], { cwd, env: { ...process.env, PORT: "0" }, stdio: ["ignore", "pipe", "pipe"] });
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

// <scratch>/site is the site being served; <scratch>/site-private is a neighbour that starts the same way.
function scratchLayout() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ff-dev-server-"));
  const site = path.join(scratch, "site");
  const neighbour = path.join(scratch, "site-private");
  fs.mkdirSync(site);
  fs.mkdirSync(neighbour);
  fs.writeFileSync(path.join(site, "index.html"), "<!doctype html><p>the site</p>");
  fs.writeFileSync(path.join(neighbour, "secret.txt"), "NEIGHBOUR SECRET");
  return { scratch, site };
}

test("the dev server serves a file from its own site", async () => {
  const { scratch, site } = scratchLayout();
  const server = await startServer(site);
  try {
    const response = await fetch(`${server.base}/index.html`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /the site/);
  } finally {
    server.stop();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("a request cannot reach a file in a neighbouring folder whose name starts the same way", async () => {
  const { scratch, site } = scratchLayout();
  const server = await startServer(site);
  try {
    const response = await fetch(`${server.base}/..%2Fsite-private%2Fsecret.txt`);
    assert.equal(response.status, 403);
    assert.ok(!(await response.text()).includes("NEIGHBOUR SECRET"));
  } finally {
    server.stop();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("a request cannot climb out of the site to an unrelated file", async () => {
  const { scratch, site } = scratchLayout();
  const server = await startServer(site);
  try {
    const response = await fetch(`${server.base}/..%2F..%2F..%2F..%2Fetc%2Fpasswd`);
    assert.equal(response.status, 403);
  } finally {
    server.stop();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

// Raw request so the path reaches the server exactly as written (fetch would normalise dot segments).
function rawGet(base, rawPath) {
  const http = require("node:http");
  return new Promise((resolve, reject) => {
    const { hostname, port } = new URL(base);
    http.get({ hostname, port, path: rawPath }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    }).on("error", reject);
  });
}

test("a malformed percent escape answers 400 and the server keeps serving", async () => {
  const { scratch, site } = scratchLayout();
  const server = await startServer(site);
  try {
    const bad = await rawGet(server.base, "/%E0%A4%A");
    assert.equal(bad.status, 400);
    const good = await rawGet(server.base, "/index.html");
    assert.equal(good.status, 200);
  } finally {
    server.stop();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("dotfiles, dot-folders and node_modules are never served", async () => {
  const { scratch, site } = scratchLayout();
  fs.writeFileSync(path.join(site, ".env"), "SECRET_TOKEN=abc");
  fs.mkdirSync(path.join(site, ".git"));
  fs.writeFileSync(path.join(site, ".git", "config"), "GIT SECRET");
  fs.mkdirSync(path.join(site, ".well-known"));
  fs.writeFileSync(path.join(site, ".well-known", "x.txt"), "WELL KNOWN");
  fs.mkdirSync(path.join(site, "node_modules", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(site, "node_modules", "pkg", "package.json"), "{\"name\":\"pkg\"}");
  fs.mkdirSync(path.join(site, "foo"));
  const server = await startServer(site);
  try {
    for (const p of ["/.env", "/.git/config", "/%2egit/config", "/%2Eenv", "/foo/../.git/config", "/.well-known/x.txt", "/node_modules/pkg/package.json", "/%6eode_modules/pkg/package.json"]) {
      const r = await rawGet(server.base, p);
      assert.equal(r.status, 404, p);
      assert.ok(!/SECRET|WELL KNOWN|"pkg"/.test(r.body), p);
    }
    assert.equal((await rawGet(server.base, "/index.html")).status, 200);
  } finally {
    server.stop();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("the walks list opens with or without a trailing slash, as on Netlify", async () => {
  const { scratch, site } = scratchLayout();
  fs.writeFileSync(path.join(site, "app.html"), "<!doctype html><p>the app shell</p>");
  const server = await startServer(site);
  try {
    for (const route of ["/walks", "/walks/"]) {
      const response = await fetch(`${server.base}${route}`);
      assert.equal(response.status, 200, route);
      assert.match(await response.text(), /the app shell/, route);
    }
  } finally {
    server.stop();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("a trail sign's address /sign/<id> redirects to the walk as a sign arrival, as on the live site", async () => {
  const { scratch, site } = scratchLayout();
  const server = await startServer(site);
  try {
    for (const pathname of ["/sign/save-the-forest", "/sign/save-the-forest/"]) {
      const response = await fetch(`${server.base}${pathname}`, { redirect: "manual" });
      assert.equal(response.status, 302, pathname);
      assert.equal(response.headers.get("location"), "/walks/save-the-forest?from=sign", pathname);
    }
  } finally {
    server.stop();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
