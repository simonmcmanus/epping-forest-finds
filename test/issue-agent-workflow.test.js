"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const workflow = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "claude-issue-agent.yml"), "utf8");
const allowed = (workflow.match(/--allowedTools "([^"]*)"/) || [])[1];

test("issue agent can run repo tests but not arbitrary Python from issue text", () => {
  assert.ok(allowed, "the issue agent declares an allowed tool list");
  const tools = allowed.split(",");
  assert.ok(tools.includes("Bash(npm run test:*)"), "repo tests (including npm run test:py) stay runnable");
  assert.equal(tools.filter(tool => /python/i.test(tool)).length, 0, "no direct python entry such as python3:*");
});
