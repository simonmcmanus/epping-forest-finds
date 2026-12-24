// The opaque reference that stands for a device in a public issue or comment (spec-community.md, Rewards
// and Data deletion). Shared by the filer, which writes it, and the deletion, which recognises it.
const { createHmac } = require("crypto");

function reporterRef(deviceId, secret) {
  return createHmac("sha256", secret || "forest-finds").update(deviceId).digest("hex").slice(0, 24);
}

// The same secret the filer uses: COMMUNITY_REF_SECRET, else its GitHub token.
function refSecret(env = process.env) {
  const token = env.GITHUB_TOKEN || env.GH_TOKEN || env.GITHUB_FINE_GRAINED_TOKEN || env.GITHUB_PAT || "";
  return env.COMMUNITY_REF_SECRET || String(token).trim().replace(/^['"]|['"]$/g, "");
}

// The server writes its reference line after anything the person typed, so only the last one counts. A report sent
// without a device carries "reporter-ref:none", so a line someone typed above it is never the last.
function lastReporterRef(text) {
  const lines = [...String(text || "").matchAll(/^- Reporter ref: reporter-ref:(none|[a-f0-9]+)\s*$/gm)];
  return lines.length ? lines[lines.length - 1][1] : "";
}

module.exports = { reporterRef, refSecret, lastReporterRef };
