"use strict";

// The developer-only fake tree (dev/fake-tree.js): it must work on the local dev server and be
// absent from production builds. Spec: spec/spec-community.md "Dev fake tree".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const http = require("http");
const { execFileSync, spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const SCRIPT = path.join(ROOT, "dev", "fake-tree.js");
const STRIP = path.join(ROOT, "scripts", "strip-dev-tools.js");

function committedHtml() {
  return execFileSync("git", ["ls-files", "*.html"], { cwd: ROOT, encoding: "utf8" })
    .split("\n").filter(Boolean).filter((f) => fs.existsSync(path.join(ROOT, f)));
}

test("production-safety guard: the last command of the build script is strip-dev-tools", () => {
  const build = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts.build;
  const steps = build.split("&&").map((s) => s.trim());
  assert.equal(steps[steps.length - 1], "node scripts/strip-dev-tools.js");
});

test("production-safety guard: no committed page references the fake tree script or its allow flag", () => {
  const files = committedHtml();
  assert.ok(files.includes("app.html"));
  for (const file of files) {
    const html = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.ok(!html.includes("fake-tree"), `${file} must not load the dev fake tree`);
    assert.ok(!html.includes("__FF_DEV_TOOLS_ALLOWED__"), `${file} must not set the dev tools flag`);
  }
});

const APP_HTML = '<html><body>\n  <script src="js/native.js"></script>\n</body></html>\n';

function makeTree() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ff-strip-"));
  fs.mkdirSync(path.join(tmp, "dev"));
  fs.copyFileSync(SCRIPT, path.join(tmp, "dev", "fake-tree.js"));
  fs.writeFileSync(path.join(tmp, "dev", "palette-lab.html"), "<html></html>");
  fs.writeFileSync(path.join(tmp, "app.html"), APP_HTML);
  fs.writeFileSync(path.join(tmp, "nearby-index.html"), APP_HTML);
  return tmp;
}
function runStrip(tmp, vars, extra = []) {
  const env = { ...process.env };
  delete env.NETLIFY;
  delete env.CONTEXT;
  Object.assign(env, vars);
  return execFileSync("node", [STRIP, "--root", tmp, ...extra], { env, encoding: "utf8" });
}
function withTree(fn) {
  const tmp = makeTree();
  try { fn(tmp); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
const hasScript = (tmp) => fs.existsSync(path.join(tmp, "dev", "fake-tree.js"));
const page = (tmp, f = "app.html") => fs.readFileSync(path.join(tmp, f), "utf8");

test("the build does nothing outside Netlify, so local and CI builds keep the fake tree", () => {
  withTree((tmp) => {
    assert.match(runStrip(tmp, {}), /skipped/);
    assert.ok(hasScript(tmp));
    assert.equal(page(tmp), APP_HTML);
    runStrip(tmp, { NETLIFY: "false" });
    assert.ok(hasScript(tmp));
  });
});

test("production-safety guard: production, unknown and missing contexts on Netlify delete the fake tree and inject nothing", () => {
  for (const vars of [{ NETLIFY: "true", CONTEXT: "production" }, { NETLIFY: "true", CONTEXT: "mystery" }, { NETLIFY: "true" }, { CONTEXT: "production" }, { CONTEXT: "Deploy-Preview" }]) {
    withTree((tmp) => {
      runStrip(tmp, vars);
      assert.ok(!hasScript(tmp), JSON.stringify(vars));
      assert.ok(fs.existsSync(path.join(tmp, "dev", "palette-lab.html")), "other dev pages are left alone");
      for (const f of ["app.html", "nearby-index.html"]) {
        assert.ok(!page(tmp, f).includes("__FF_DEV_TOOLS_ALLOWED__") && !page(tmp, f).includes("fake-tree"), `${f} ${JSON.stringify(vars)}`);
      }
      runStrip(tmp, vars);
      assert.ok(!hasScript(tmp), "stripping twice is harmless");
    });
  }
});

test("deploy previews and branch deploys keep the fake tree and inject it once, before native.js", () => {
  for (const context of ["deploy-preview", "branch-deploy"]) {
    withTree((tmp) => {
      const vars = { NETLIFY: "true", CONTEXT: context };
      runStrip(tmp, vars);
      runStrip(tmp, vars);
      assert.ok(hasScript(tmp), context);
      for (const f of ["app.html", "nearby-index.html"]) {
        const html = page(tmp, f);
        assert.equal(html.split("__FF_DEV_TOOLS_ALLOWED__=true").length - 1, 1, `${f} flag once`);
        assert.equal(html.split('src="/dev/fake-tree.js"').length - 1, 1, `${f} script once`);
        assert.ok(html.indexOf("__FF_DEV_TOOLS_ALLOWED__") < html.indexOf('src="/dev/fake-tree.js"'));
        assert.ok(html.indexOf('src="/dev/fake-tree.js"') < html.indexOf('src="js/native.js"'));
      }
    });
  }
});

test("--force strips without NETLIFY", () => {
  withTree((tmp) => {
    runStrip(tmp, {}, ["--force"]);
    assert.ok(!hasScript(tmp));
  });
});

function request(port, urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ port, path: urlPath, host: "127.0.0.1" }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    }).on("error", reject);
  });
}

function freePort() {
  return new Promise((resolve) => {
    const probe = http.createServer();
    probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
}

test("the local dev server injects the fake tree into app pages and serves the script", async () => {
  const port = await freePort();
  const child = spawn("node", ["server.js"], { cwd: ROOT, env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
  try {
    for (let i = 0; i < 50; i++) {
      try { await request(port, "/app.html"); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    for (const route of ["/nearby", "/nearby/search", "/settings", "/community", "/app.html"]) {
      const page = await request(port, route);
      assert.equal(page.status, 200, route);
      const flag = page.body.indexOf("__FF_DEV_TOOLS_ALLOWED__=true");
      const script = page.body.indexOf('src="/dev/fake-tree.js"');
      const native = page.body.indexOf('src="js/native.js"');
      assert.ok(flag >= 0 && flag < script && script < native, `${route}: flag, then dev script, then native.js`);
    }
    const script = await request(port, "/dev/fake-tree.js");
    assert.equal(script.status, 200);
    assert.match(script.body, /DEV fake tree/);
    const marketing = await request(port, "/");
    assert.ok(!marketing.body.includes("fake-tree"), "the marketing homepage never gets the dev tools");
  } finally {
    child.kill();
  }
});

// ---- the script itself, in a fake browser ---------------------------------------------------------

function fakeWindow({ allowed, search, stored }) {
  const storage = new Map(stored ? Object.entries(stored) : []);
  const realGeolocation = { real: true };
  const navigator = { geolocation: realGeolocation, permissions: { query: async () => ({ state: "prompt" }) } };
  const elements = [];
  const doc = {
    readyState: "complete",
    body: { appendChild: (e) => elements.push(e) },
    createElement: () => ({ style: {}, setAttribute() {}, addEventListener() {}, appendChild() {}, set textContent(v) {}, set hidden(v) {} }),
    addEventListener() {},
  };
  const win = {
    navigator, document: doc, location: { search, href: "http://localhost/nearby" + search },
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
    fetch: async () => { throw new Error("offline"); },
  };
  if (allowed) win.__FF_DEV_TOOLS_ALLOWED__ = true;
  win.window = win;
  return { win, storage, realGeolocation, elements };
}

function load(env) {
  const intervals = [];
  const context = vm.createContext(Object.assign(env.win, { URLSearchParams, URL, Promise, Math, Date, JSON, Object, String, Number, Error, TypeError, setInterval: (f) => { intervals.push(f); return 1; } }));
  vm.runInContext(fs.readFileSync(SCRIPT, "utf8"), context);
  return intervals;
}

test("without the dev tools flag the fake tree changes nothing, even with ?fakeTree=1", () => {
  const env = fakeWindow({ allowed: false, search: "?fakeTree=1", stored: { "ff-dev-fake-tree": "{}" } });
  load(env);
  assert.equal(env.win.navigator.geolocation, env.realGeolocation);
  assert.equal(env.elements.length, 0);
  assert.equal(env.storage.has("ff-dev-fake-tree"), false, "a stale activation is cleared");
});

test("with the flag but no activation the fake tree is inert", () => {
  const env = fakeWindow({ allowed: true, search: "" });
  load(env);
  assert.equal(env.win.navigator.geolocation, env.realGeolocation);
  assert.equal(env.elements.length, 0);
});

test("with the flag and ?fakeTree=1 geolocation reports a fix at the tree, and moves with the offset", async () => {
  const env = fakeWindow({ allowed: true, search: "?fakeTree=1" });
  const intervals = load(env);
  const geo = env.win.navigator.geolocation;
  assert.notEqual(geo, env.realGeolocation);
  const at = await new Promise((resolve) => geo.getCurrentPosition(resolve));
  assert.ok(Math.abs(at.coords.latitude - 51.6422064) < 1e-9);
  assert.ok(Math.abs(at.coords.longitude - 0.0279402) < 1e-9);
  assert.equal(at.coords.accuracy, 5);
  assert.equal((await env.win.navigator.permissions.query({ name: "geolocation" })).state, "granted");

  const seen = [];
  const id = geo.watchPosition((p) => seen.push(p));
  await new Promise((r) => setImmediate(r));
  assert.equal(seen.length, 1);
  intervals.forEach((f) => f());
  assert.equal(seen.length, 2, "watchers get a fix on the interval");
  geo.clearWatch(id);
  intervals.forEach((f) => f());
  assert.equal(seen.length, 2);
  assert.ok(JSON.parse(env.storage.get("ff-dev-fake-tree")), "activation persists across reloads");
});

test("?fakeTree=off switches the fake tree off and forgets it", () => {
  const env = fakeWindow({ allowed: true, search: "?fakeTree=off", stored: { "ff-dev-fake-tree": JSON.stringify({ north: 50 }) } });
  load(env);
  assert.equal(env.win.navigator.geolocation, env.realGeolocation);
  assert.equal(env.storage.has("ff-dev-fake-tree"), false);
});

test("?fakeTree=off removes the location choice only if the fake tree wrote it", () => {
  const wrote = fakeWindow({ allowed: true, search: "?fakeTree=1" });
  load(wrote);
  assert.equal(wrote.storage.get("ff-location-v1"), "granted");
  const offA = fakeWindow({ allowed: true, search: "?fakeTree=off", stored: Object.fromEntries(wrote.storage) });
  load(offA);
  assert.equal(offA.storage.has("ff-location-v1"), false);

  const own = fakeWindow({ allowed: true, search: "?fakeTree=1", stored: { "ff-location-v1": "denied" } });
  load(own);
  const offB = fakeWindow({ allowed: true, search: "?fakeTree=off", stored: Object.fromEntries(own.storage) });
  load(offB);
  assert.equal(offB.storage.get("ff-location-v1"), "denied", "the player's own choice survives");
});

test("a stored activation keeps the fake tree on after a reload, at the stored offset", async () => {
  const env = fakeWindow({ allowed: true, search: "", stored: { "ff-dev-fake-tree": JSON.stringify({ north: 50, east: 0, accuracy: 20 }) } });
  load(env);
  const pos = await new Promise((resolve) => env.win.navigator.geolocation.getCurrentPosition(resolve));
  assert.ok(Math.abs((pos.coords.latitude - 51.6422064) * 111320 - 50) < 0.01);
  assert.equal(pos.coords.accuracy, 20);
});
