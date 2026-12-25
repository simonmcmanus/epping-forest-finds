// Daily: delete the single-use code records (native-code-used/<jti>, written by auth-native-token.js), the token
// revocations (native-revoked/<jti>, written by auth-native-logout.js and auth-delete-account.js) and the
// deleted-account markers (account-deleted/<account>, auth-delete-account.js) and the deleted-device records
// (deleted-device/<hash>, lib/deleted-devices.js, a year) and the lists of an unfinished account deletion
// (account-leaving/<account>, lib/community-delete.js) whose own `exp` has passed. All but the device records only matter
// until the code or token would have expired anyway; those until nothing can still be waiting to be sent from the device.
// An unexpired record is never touched, and a record without a numeric exp (malformed, or unreadable right now) is left alone rather than guessed at.
// Best effort: a failed read or delete is skipped and the next run tries again; at most PRUNE_MAX_PER_RUN per run.
// Nothing here logs keys or contents, since the keys are token ids.
// Schedule is declared in netlify.toml ([functions."auth-native-prune-scheduled"]).
const { openStore } = require("./lib/community-store");
const { mapLimit } = require("./lib/map-limit");

const PREFIXES = ["native-code-used/", "native-revoked/", "account-deleted/", "deleted-device/", "account-leaving/"];
// The cap is on deletions. Keys are listed page by page, the prefixes interleaved so none starves the others, and the
// scan stops at PRUNE_MAX_PER_RUN deletions or PRUNE_MAX_SCANNED keys looked at, so unexpired records never hide expired ones
// behind them (up to the scan bound) and a run stays bounded.
const PRUNE_MAX_PER_RUN = 2000;
const PRUNE_MAX_SCANNED = 20000;
const PRUNE_BATCH = 200;
const PRUNE_CONCURRENCY = 8;

// Pulls keys lazily from one paginated listing per prefix, one from each in turn, so a run never lists more than it will look at.
function interleavedKeys(store) {
  const sources = PREFIXES.map((prefix) => ({ pages: store.pages(prefix)[Symbol.asyncIterator](), buffer: [], at: 0, done: false }));
  async function take(source) {
    while (source.at >= source.buffer.length && !source.done) {
      const next = await source.pages.next();
      if (next.done) source.done = true; else { source.buffer = next.value; source.at = 0; }
    }
    return source.at < source.buffer.length ? source.buffer[source.at++] : undefined;
  }
  return async function nextBatch(size) {
    const out = [];
    let progressed = true;
    while (out.length < size && progressed) {
      progressed = false;
      for (const source of sources) {
        if (out.length >= size) break;
        const key = await take(source);
        if (key !== undefined) { out.push(key); progressed = true; }
      }
    }
    return out;
  };
}

async function pruneNativeRecords(store, now = Date.now()) {
  const nextBatch = interleavedKeys(store);
  let scanned = 0;
  let deleted = 0;
  while (scanned < PRUNE_MAX_SCANNED && deleted < PRUNE_MAX_PER_RUN) {
    const batch = await nextBatch(Math.min(PRUNE_BATCH, PRUNE_MAX_PER_RUN - deleted, PRUNE_MAX_SCANNED - scanned));
    if (!batch.length) break;
    const results = await mapLimit(batch, PRUNE_CONCURRENCY, async (key) => {
      try {
        const record = await store.get(key);
        if (!record || typeof record.exp !== "number" || !Number.isFinite(record.exp) || record.exp > now) return 0;
        await store.delete(key);
        return 1;
      } catch { return 0; }
    });
    scanned += batch.length;
    deleted += results.reduce((a, b) => a + b, 0);
  }
  return { scanned, deleted };
}

exports.pruneNativeRecords = pruneNativeRecords;
exports.handler = async (event) => {
  const summary = await pruneNativeRecords(openStore(event));
  console.log("auth-native-prune", JSON.stringify(summary));
  return { statusCode: 200, body: JSON.stringify(summary) };
};
