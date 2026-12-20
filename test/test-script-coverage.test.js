"use strict";

// Guard: every node test file (*.test.js under test/ outside test/e2e, and under
// scripts/) must be run by an npm test script, so a new test file cannot sit unrun
// (as seven did before #1244). Only scripts named `test` or `test:*` that run it
// with node (`node ...` / `node --test ...`) count; a mention in test:e2e does not.
// A file deliberately not run by `node` must be listed below with a reason.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

const ALLOWLIST = {
  // (none today) "test/example.test.js": "reason it is run another way",
};

function scriptReferences(scripts) {
  // Only the `node ...` segments of each command (split on && ; |) count as running a file.
  const text = Object.entries(scripts)
    .filter(([name]) => name === "test" || name.startsWith("test:"))
    .flatMap(([, command]) => command.split(/&&|\|\||;|\|/))
    .map((part) => part.trim())
    .filter((part) => /^node\s/.test(part))
    .join(" ");
  return new Set(text.match(/\b(?:test|scripts)\/[\w./-]+\.test\.js\b/g) || []);
}

function unreferencedTestFiles(files, scripts) {
  const referenced = scriptReferences(scripts);
  return files.filter((file) => !referenced.has(file) && !(file in ALLOWLIST));
}

function walk(dir, skip) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return skip.has(rel) || entry.name === "node_modules" ? [] : walk(rel, skip);
    return entry.name.endsWith(".test.js") ? [rel] : [];
  });
}

function listTestFiles() {
  return [...walk("test", new Set(["test/e2e"])), ...walk("scripts", new Set())].sort();
}

const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;

test("every test/*.test.js file is run by an npm test script or explicitly allowlisted", () => {
  assert.deepEqual(unreferencedTestFiles(listTestFiles(), scripts), []);
});

test("the guard reports an unreferenced test file under scripts/ or a test/ subdirectory", () => {
  const extra = ["scripts/new-thing.test.js", "test/sub/new-thing.test.js"];
  assert.deepEqual(unreferencedTestFiles([...listTestFiles(), ...extra], scripts), extra);
});

test("a test file named only in a non-node script (test:e2e) is not counted as run", () => {
  const scripts2 = { "test:e2e": "npx playwright test test/only-e2e.test.js", test: "node --test test/a.test.js" };
  assert.deepEqual(unreferencedTestFiles(["test/a.test.js", "test/only-e2e.test.js"], scripts2), ["test/only-e2e.test.js"]);
});

test("the guard reports a test file that is dropped from the test scripts", () => {
  const files = listTestFiles();
  const dropped = "test/dev-server.test.js";
  assert.ok(files.includes(dropped));
  const trimmed = Object.fromEntries(
    Object.entries(scripts).map(([name, command]) => [name, command.split(` ${dropped}`).join("")])
  );
  assert.deepEqual(unreferencedTestFiles(files, trimmed), [dropped]);
});

test("every allowlist entry names an existing file and gives a reason", () => {
  for (const [file, reason] of Object.entries(ALLOWLIST)) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} no longer exists`);
    assert.ok(String(reason).trim().length > 10, `${file} needs a reason`);
  }
});
