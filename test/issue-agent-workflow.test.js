"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const workflow = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "claude-issue-agent.yml"), "utf8");
const allowed = (workflow.match(/--allowedTools "([^"]*)"/) || [])[1];

test("issue agent cannot execute repo code in the job that holds write tokens", () => {
  assert.ok(allowed, "the issue agent declares an allowed tool list");
  const tools = allowed.split(",");
  assert.ok(tools.includes("Edit") && tools.includes("Write"), "it still writes code and tests");
  const execution = tools.filter(tool => /^Bash\((node|npm|npx|python|sh|bash)\b/i.test(tool));
  assert.deepEqual(execution, [], "no tool runs node, npm, npx, python or a shell");
  assert.ok(!/npm ci|playwright install/.test(workflow), "dependencies are not installed in the write-token job");
});

test("issue agent cannot write git config, hooks or filter attributes that git would then execute", () => {
  const denied = ((workflow.match(/--disallowedTools "([^"]*)"/) || [])[1] || "").split(",");
  for (const tool of ["Edit", "Write"]) {
    for (const target of [".git/**", "**/.git/**", ".gitattributes", "**/.gitattributes"]) {
      assert.ok(denied.includes(`${tool}(${target})`), `${tool}(${target}) is denied`);
    }
  }
  assert.match(workflow, /GIT_CONFIG_KEY_0: core\.hooksPath/, "git hooks are disabled for the agent's git commands");
  assert.match(workflow, /GIT_CONFIG_KEY_1: core\.fsmonitor/, "git fsmonitor is disabled for the agent's git commands");
});
