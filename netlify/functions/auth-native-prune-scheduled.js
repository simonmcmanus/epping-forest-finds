// Daily: delete the single-use code records (native-code-used/<jti>, written by auth-native-token.js) and the token
// revocations (native-revoked/<jti>, written by auth-native-logout.js) whose own `exp` has passed. Both only matter until
// the code or token would have expired anyway, so a record past its exp can never change an answer. An unexpired record is
// never touched, and a record without a numeric exp (malformed, or unreadable right now) is left alone rather than guessed at.
// Best effort: a failed read or delete is skipped and the next run tries again; at most PRUNE_MAX_PER_RUN per run.
// Nothing here logs keys or contents, since the keys are token ids.
// Schedule is declared in netlify.toml ([functions."auth-native-prune-scheduled"]).
const { openStore } = require("./lib/community-store");
const { mapLimit } = require("./lib/map-limit");

const PREFIXES = ["native-code-used/", "native-revoked/"];
const PRUNE_MAX_PER_RUN = 2000;
const PRUNE_CONCURRENCY = 8;

async function pruneNativeRecords(store, now = Date.now()) {
  const keys = [];
  for (const prefix of PREFIXES) keys.push(...(await store.list(prefix)));
  const results = await mapLimit(keys.slice(0, PRUNE_MAX_PER_RUN), PRUNE_CONCURRENCY, async (key) => {
    try {
      const record = await store.get(key);
      if (!record || typeof record.exp !== "number" || !Number.isFinite(record.exp) || record.exp > now) return 0;
      await store.delete(key);
      return 1;
    } catch { return 0; }
  });
  return { scanned: Math.min(keys.length, PRUNE_MAX_PER_RUN), deleted: results.reduce((a, b) => a + b, 0) };
}

exports.pruneNativeRecords = pruneNativeRecords;
exports.handler = async (event) => {
  const summary = await pruneNativeRecords(openStore(event));
  console.log("auth-native-prune", JSON.stringify(summary));
  return { statusCode: 200, body: JSON.stringify(summary) };
};
