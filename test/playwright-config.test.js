const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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
