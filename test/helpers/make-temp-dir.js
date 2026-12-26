// A temporary folder that is removed when the test process exits, whether its tests passed or failed, or the run was stopped.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const made = [];
const remove = () => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); };
process.on("exit", remove);
// A signal ends the process with no "exit" event: the folders go first, then the signal does what it would have done.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, () => { remove(); process.kill(process.pid, signal); });
}

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

module.exports = { makeTempDir };
