"use strict";

// Guard: every test/*.test.js file must be run by an npm test script, so a new
// test file cannot sit unrun (as seven did before #1244). A file that is
// deliberately not run by `node --test` must be listed below with a reason.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

const ALLOWLIST = {
  // (none today) "test/example.test.js": "reason it is run another way",
};

function scriptReferences(scripts) {
  const text = Object.entries(scripts)
    .filter(([name]) => name === "test" || name.startsWith("test:"))
    .map(([, command]) => command)
    .join(" ");
  return new Set(text.match(/\b(?:test|scripts)\/[\w./-]+\.test\.js\b/g) || []);
}

function unreferencedTestFiles(files, scripts) {
  const referenced = scriptReferences(scripts);
  return files.filter((file) => !referenced.has(file) && !(file in ALLOWLIST));
}

function listTestFiles() {
  return fs.readdirSync(path.join(ROOT, "test"))
    .filter((name) => name.endsWith(".test.js"))
    .map((name) => `test/${name}`)
    .sort();
}

const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;

test("every test/*.test.js file is run by an npm test script or explicitly allowlisted", () => {
  assert.deepEqual(unreferencedTestFiles(listTestFiles(), scripts), []);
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
