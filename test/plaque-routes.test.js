"use strict";
// Hosting for a plaque's own page, /plaques/<slug>/: served as its generated file, the app shell when it has none, public and
// indexable, and bare /plaques (and /plaques/) goes to the Nearby plaques list. netlify.toml and the dev server say the same.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.join(__dirname, "..");
const toml = fs.readFileSync(path.join(root, "netlify.toml"), "utf8");
const rules = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"\s+to = "([^"]+)"\s+status = (\d+)/g)].map((match) => ({ from: match[1], to: match[2], status: match[3] }));
const rule = (from) => rules.find((r) => r.from === from);

test("netlify.toml sends bare /plaques and /plaques/ to the Nearby plaques list with a 301", () => {
  for (const from of ["/plaques", "/plaques/"]) {
    assert.deepEqual({ ...rule(from) }, { from, to: "/nearby/plaques/", status: "301" });
  }
});

test("netlify.toml falls back to the app shell for a plaque with no generated page, and gates and noindexes nothing", () => {
  assert.deepEqual({ ...rule("/plaques/:slug/") }, { from: "/plaques/:slug/", to: "/app.html", status: "200" });
  assert.equal(rule("/plaques/:slug").to, "/app.html");
  assert.ok(!/for = "\/plaques/.test(toml), "no header rule (noindex) for /plaques");
  const gate = fs.readFileSync(path.join(root, "netlify", "edge-functions", "alpha-gate.js"), "utf8");
  assert.ok(!/\/plaques/.test(gate), "the alpha gate does not cover /plaques");
});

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

test("the dev server redirects /plaques, serves a generated plaque page, and falls back to the app shell", async () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "ff-plaques-"));
  fs.writeFileSync(path.join(site, "app.html"), "<!doctype html><p>app shell</p>");
  fs.mkdirSync(path.join(site, "plaques", "ken-campbell"), { recursive: true });
  fs.writeFileSync(path.join(site, "plaques", "ken-campbell", "index.html"), "<!doctype html><p>ken page</p>");
  const server = await startServer(site);
  try {
    for (const pathname of ["/plaques", "/plaques/"]) {
      const redirected = await fetch(`${server.base}${pathname}`, { redirect: "manual" });
      assert.equal(redirected.status, 301);
      assert.equal(redirected.headers.get("location"), "/nearby/plaques/");
    }
    assert.match(await (await fetch(`${server.base}/plaques/ken-campbell/`)).text(), /ken page/);
    assert.match(await (await fetch(`${server.base}/plaques/no-such-plaque/`)).text(), /app shell/);
  } finally {
    server.stop();
    fs.rmSync(site, { recursive: true, force: true });
  }
});
