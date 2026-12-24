/**
 * Netlify build decision (netlify/ignore-draft-pr.js): exit 0 skips the build, exit 1 builds.
 * Draft pull requests must still publish a deploy preview.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const SCRIPT = process.env.NETLIFY_IGNORE_SCRIPT || path.join(__dirname, "..", "netlify", "ignore-draft-pr.js");
const STUB = path.join(__dirname, "fixtures", "netlify-ignore-fetch-stub.cjs");

function decide(env, cwd = path.join(__dirname, "..")) {
  const clean = { PATH: process.env.PATH };
  const res = spawnSync(process.execPath, ["--require", STUB, SCRIPT], { env: { ...clean, ...env }, cwd, encoding: "utf8" });
  return res.status;
}

const prEnv = {
  CONTEXT: "deploy-preview",
  PULL_REQUEST: "true",
  REVIEW_ID: "123",
  REPOSITORY_URL: "https://github.com/example/example",
  GITHUB_TOKEN: "token",
};

// A throwaway repository with a parent commit and a commit that changes app code. Built per test so
// the result never depends on the history of the checkout (CI uses a shallow clone).
function repoWithAppCodeChange() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netlify-ignore-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  fs.mkdirSync(path.join(dir, "js"));
  fs.writeFileSync(path.join(dir, "js", "app.js"), "1\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  fs.writeFileSync(path.join(dir, "js", "app.js"), "2\n");
  git("commit", "-q", "-am", "change app code");
  return { dir, ref: git("rev-parse", "HEAD"), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("a draft pull request still builds a deploy preview", () => {
  assert.equal(decide(prEnv), 1);
});

test("a pull request ready for review builds a deploy preview", () => {
  assert.equal(decide({ ...prEnv, GITHUB_TOKEN: "" }), 1);
});

test("a production merge that changes app code is left to the cache-version workflow", () => {
  const repo = repoWithAppCodeChange();
  try {
    assert.equal(decide({ CONTEXT: "production", COMMIT_REF: repo.ref }, repo.dir), 0);
  } finally {
    repo.cleanup();
  }
});

// A merge of `side` into the main line, with the files each side changed since the common base.
function repoWithMerge({ mainFile, sideFile }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netlify-ignore-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const commit = (file) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), `${file}\n`);
    git("add", ".");
    git("commit", "-q", "-m", file);
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  commit("README.md");
  git("checkout", "-q", "-b", "side");
  commit(sideFile);
  git("checkout", "-q", "main");
  commit(mainFile);
  git("merge", "-q", "--no-ff", "-m", "merge", "side");
  return { dir, ref: git("rev-parse", "HEAD"), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("a production merge that brings in only non-app files builds, even when the main line had app changes", () => {
  const repo = repoWithMerge({ mainFile: "js/app.js", sideFile: "docs/note.md" });
  try {
    assert.equal(decide({ CONTEXT: "production", COMMIT_REF: repo.ref }, repo.dir), 1);
  } finally {
    repo.cleanup();
  }
});

test("a production merge that brings in app changes is left to the cache-version workflow", () => {
  const repo = repoWithMerge({ mainFile: "docs/note.md", sideFile: "js/app.js" });
  try {
    assert.equal(decide({ CONTEXT: "production", COMMIT_REF: repo.ref }, repo.dir), 0);
  } finally {
    repo.cleanup();
  }
});

// One commit on top of a base, changing exactly `files`.
function repoWithCommit(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netlify-ignore-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  write("README.md", "base\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  for (const file of files) write(file, "changed\n");
  git("add", ".");
  git("commit", "-q", "-m", "chore: bump cache version");
  return { dir, ref: git("rev-parse", "HEAD"), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const APP_MARKER = "js/app-cache-version.js";
const DATA_MARKER = "js/data-cache-version.js";

for (const [name, files, expected] of [
  ["the app version bump is released", [APP_MARKER], 1],
  ["the data version bump is released", [DATA_MARKER], 1],
  ["a bump of both versions is released", [APP_MARKER, DATA_MARKER], 1],
  ["a version marker changed along with app code waits for the cache-version workflow", [APP_MARKER, "js/app.js"], 0],
  ["a version marker changed along with data waits for the cache-version workflow", [DATA_MARKER, "data/places.json"], 0],
]) {
  test(`in production, ${name}`, () => {
    const repo = repoWithCommit(files);
    try {
      assert.equal(decide({ CONTEXT: "production", COMMIT_REF: repo.ref }, repo.dir), expected);
    } finally {
      repo.cleanup();
    }
  });
}
