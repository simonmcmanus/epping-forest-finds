const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// Baselines are keyed on the screenshot name alone, so two tests sharing one write the same file at
// once during a parallel update. A bare "name.png" passed as an argument or listed in an array is a
// screenshot name, whether it goes straight to toHaveScreenshot or through a helper.
const NAME = /[(,[]\s*(["'`])([\w-]+\.png)\1\s*(?=[,)\]])/g;

test("no two E2E screenshots share a baseline name", () => {
  const root = path.join(__dirname, "e2e");
  const uses = new Map();
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!file.endsWith(".js")) continue;
    const source = fs.readFileSync(path.join(root, file), "utf8");
    for (const match of source.matchAll(NAME)) {
      const line = source.slice(0, match.index).split("\n").length;
      uses.set(match[2], [...(uses.get(match[2]) || []), `${file}:${line}`]);
    }
  }
  assert.ok(uses.size > 100, "screenshot names were not found");
  const shared = [...uses].filter(([, at]) => at.length > 1).map(([name, at]) => `${name}: ${at.join(", ")}`);
  assert.deepStrictEqual(shared, []);
});
