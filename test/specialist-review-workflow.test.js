"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

// Execute the actual github-script block with a mocked GitHub API. This exercises the
// on-demand request path, including its duplicate guard, without contacting GitHub.
const workflow = read(".github/workflows/claude-specialist.yml");
const script = workflow.match(/^ {10}script: \|\n((?: {12}[^\n]*\n|\n)+)/m)?.[1];
assert.ok(script, "the request validation script must be extractable");
const run = new (Object.getPrototypeOf(async function () {}).constructor)(
  "core", "github", "context", "process", script);
const sha = "1234567890abcdef1234567890abcdef12345678";
const name = "design-system-reviewer";

async function request(body, { draft = false, state = "open", comments = [] } = {}) {
  const outputs = {};
  const calls = [];
  await run(
    { setOutput: (key, value) => { outputs[key] = value; }, notice: () => {} },
    { rest: { pulls: { get: async () => { calls.push("get"); return { data: { state, draft, head: { sha } } }; } },
      issues: { listComments: () => {} } },
      paginate: async () => { calls.push("comments"); return comments; } },
    { repo: { owner: "owner", repo: "repo" }, issue: { number: 123 } },
    { env: { COMMENT_BODY: body } },
  );
  return { outputs, calls };
}

test("a design-system specialist request is accepted for the exact open, ready head", async () => {
  assert.deepEqual(await request(`@claude review ${name}`), {
    outputs: { run: "true", name, sha, marker: `<!-- CLAUDE_SPECIALIST:${name}:${sha} -->` },
    calls: ["get", "comments"],
  });
});

test("an existing design-system review for this head is not run again", async () => {
  const marker = `<!-- CLAUDE_SPECIALIST:${name}:${sha} -->`;
  assert.deepEqual(await request(`@claude review ${name}`, { comments: [{ body: marker }] }),
    { outputs: { run: "false" }, calls: ["get", "comments"] });
  const earlierMarker = `<!-- CLAUDE_SPECIALIST:${name}:another-head -->`;
  assert.equal((await request(`@claude review ${name}`, { comments: [{ body: earlierMarker }] })).outputs.run, "true");
});

test("specialist requests are still denied for drafts, closed PRs, or unrecognised agents", async () => {
  for (const options of [{ draft: true }, { state: "closed" }]) {
    assert.deepEqual(await request(`@claude review ${name}`, options), { outputs: { run: "false" }, calls: ["get"] });
  }
  assert.deepEqual(await request("@claude review implementer"), { outputs: { run: "false" }, calls: [] });
});

test("the design-system agent is standalone, read-only and represented in PR records", () => {
  const definition = read(`.claude/agents/${name}.md`);
  const frontMatter = definition.split("---")[1];
  assert.match(frontMatter, /^name: design-system-reviewer$/m);
  assert.match(frontMatter, /^tools: Read, Glob, Grep, Bash\(git diff:\*\), Bash\(git log:\*\), Bash\(git show:\*\), Bash\(git status:\*\)$/m);
  assert.match(read(".github/pull_request_template.md"), /^\| design-system-reviewer \| not selected \| \| \|$/m);
  const localRouting = read(".claude/skills/team/SKILL.md");
  assert.match(localRouting, /^\| [^\n]*shared design-system components[^\n]*\| `design-system-reviewer` \|$/m);
});
