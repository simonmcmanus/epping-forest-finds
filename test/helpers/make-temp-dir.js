// A temporary folder that is removed when the test process exits, whether its tests passed or failed.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const made = [];
process.on("exit", () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

module.exports = { makeTempDir };
