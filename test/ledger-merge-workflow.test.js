"use strict";
// Runs the real merge step of .github/workflows/ledger-merge.yml under bash with a fake `gh` first on PATH, and asserts
// which ledger PRs it merges: only those whose files are all ones the weekly run writes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const { requiredChecksFromCi } = require("../scripts/ready-gate.js");
const REQUIRED = requiredChecksFromCi(fs.readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8"));

// The body of the step's `run: |` block, unindented.
function mergeScript() {
  const lines = fs.readFileSync(path.join(ROOT, ".github", "workflows", "ledger-merge.yml"), "utf8").split("\n");
  const step = lines.findIndex((line) => /- name: Merge when every required check is green/.test(line));
  const run = lines.findIndex((line, i) => i > step && /^\s*run: \|\s*$/.test(line));
  assert.ok(step > -1 && run > step, "the merge step");
  const indent = lines[run].match(/^\s*/)[0].length;
  const end = lines.findIndex((line, i) => i > run && line.trim() && line.match(/^\s*/)[0].length <= indent);
  return lines.slice(run + 1, end === -1 ? undefined : end).join("\n");
}

// The step's outcome for a green ledger PR that changes `files`.
function mergeWith(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-merge-"));
  try {
    const fake = path.join(dir, "gh");
    fs.writeFileSync(path.join(dir, "files"), files.join("\n") + "\n");
    fs.writeFileSync(path.join(dir, "pr"), JSON.stringify({ state: "open", draft: false, head: { ref: "weekly-data-report/2026-01-01", sha: "abc123" } }));
    fs.writeFileSync(path.join(dir, "checks"), REQUIRED.map((name, id) => JSON.stringify({ id, name, app: { slug: "github-actions" }, status: "completed", conclusion: "success", started_at: "2026-01-01T00:00:00Z" })).join("\n") + "\n");
    fs.writeFileSync(fake, `#!/bin/bash
case "$*" in
  *"/files?"*) cat "${dir}/files" ;;
  *"/check-runs?"*) cat "${dir}/checks" ;;
  "api "*) cat "${dir}/pr" ;;
  "pr merge "*) touch "${dir}/merged" ;;
esac
`, { mode: 0o755 });
    const run = spawnSync("bash", ["-c", mergeScript()], { cwd: ROOT, encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REPO: "octo/forest", PR_NUMBER: "7", GH_TOKEN: "t", RUNNER_TEMP: dir } });
    assert.equal(run.status, 0, run.stderr);
    return { merged: fs.existsSync(path.join(dir, "merged")), out: run.stdout };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const WEEKLY = ["data/local-landmarks-food.geojson", "reports/2026-01-01.html", "index.html", "spec/spec-marketing.md", "assets/home/place-grid.json"];

test("a green weekly ledger PR merges with every file the weekly run writes, the homepage's place grid included", () => {
  const { merged, out } = mergeWith(WEEKLY);
  assert.ok(merged, out);
});

test("a ledger PR that touches anything else is left for a person", () => {
  for (const extra of ["assets/home/town-map.js", "assets/home/place-grid.json.js", "assets/home/place-gridXjson", "x/assets/home/place-grid.json", "scripts/sync-homepage-counts.js", ".github/workflows/ci.yml"]) {
    const { merged, out } = mergeWith([...WEEKLY, extra]);
    assert.ok(!merged, extra);
    assert.ok(out.includes(extra), `names ${extra}`);
  }
});
