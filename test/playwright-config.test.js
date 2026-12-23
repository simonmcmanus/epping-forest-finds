const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const config = require("../playwright.config.js");
const e2eDir = path.join(__dirname, "e2e");
const specs = fs.readdirSync(e2eDir).filter((name) => name.endsWith(".spec.js"));

function globToRegExp(glob) {
  const body = glob.replace(/^\*\*\//, "").replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, "[^/]*");
  return new RegExp(`^${body}$`);
}

test("every phone testMatch entry matches an existing spec file", () => {
  const mobile = config.projects.find((project) => project.name === "mobile");
  assert.ok(Array.isArray(mobile.testMatch) && mobile.testMatch.length > 0);
  for (const entry of mobile.testMatch) {
    const re = globToRegExp(entry);
    assert.ok(specs.some((name) => re.test(name)), `testMatch entry ${entry} matches no spec in test/e2e`);
  }
});

// What `npx playwright test` would run, asked of Playwright itself.
function listed(project, { args = [], env = {} } = {}) {
  const childEnv = { ...process.env, ...env };
  if (!env.E2E_ALL_DESKTOP) delete childEnv.E2E_ALL_DESKTOP;
  const report = JSON.parse(execFileSync(process.execPath, [
    require.resolve("@playwright/test/cli"), "test", "--list", "--reporter=json", `--project=${project}`, ...args,
  ], { cwd: path.join(__dirname, ".."), env: childEnv, encoding: "utf8", maxBuffer: 1 << 27 }));
  const tests = [];
  (function walk(suite, titles) {
    for (const spec of suite.specs || []) {
      const title = [...titles, spec.title].join(" ");
      for (let i = 0; i < spec.tests.length; i += 1) {
        tests.push({ id: `${spec.file} ${title}`, file: spec.file, snapshot: /snapshot:/.test(title), tagged: spec.tags.includes("desktop") });
      }
    }
    for (const child of suite.suites || []) walk(child, [...titles, child.title]);
  })({ suites: report.suites }, []);
  return tests;
}

test("desktop skips what the phone already runs, and keeps snapshots, desktop-only specs and @desktop tests", () => {
  const phoneSpecs = config.projects.find((project) => project.name === "mobile").testMatch.map(globToRegExp);
  const onPhone = (file) => phoneSpecs.some((re) => re.test(file));
  const everything = listed("desktop", { env: { E2E_ALL_DESKTOP: "1" } });
  const selected = listed("desktop");
  const expected = everything.filter((t) => t.snapshot || t.tagged || !onPhone(t.file));

  assert.deepEqual(selected.map((t) => t.id).sort(), expected.map((t) => t.id).sort());
  assert.ok(expected.some((t) => t.tagged && onPhone(t.file) && !t.snapshot), "a tagged phone-spec test runs on desktop");
  assert.ok(selected.length < everything.length, "desktop no longer repeats the phone's functional tests");

  // CI's own --grep / --grep-invert narrow the selection rather than replace it.
  const functional = listed("desktop", { args: ["--grep-invert", "snapshot:"] });
  const snapshots = listed("desktop", { args: ["--grep", "snapshot:"] });
  assert.equal(functional.length, expected.filter((t) => !t.snapshot).length);
  assert.equal(snapshots.length, everything.filter((t) => t.snapshot).length);
});
