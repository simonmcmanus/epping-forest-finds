// Every 10 minutes: fold the tracking store's raw batches into one file per day, migrate a page of
// the old one-blob-per-POST layout, and drop daily files past the retention period, so the admin
// read never has to list or download more than the days it shows (lib/tracking-store.js).
// Schedule is in netlify.toml; scheduled functions get 30 s, so the job stops at 20 s and the next
// run carries on.
//
// On production it also looks after "tracking-dev", where the live site's events were filed while it
// could not recognise itself as production: that history is copied into "tracking" once
// (copyHistory), and the store is still compacted so its retention keeps running.
const { connectLambda } = require("@netlify/blobs");
const tracking = require("./lib/tracking-store");
const { isProductionDeploy } = require("./lib/deploy-context");
const { openAdapter, retentionDays } = require("./track");

const BUDGET_MS = 20000;
const OLD_STORE = "tracking-dev";

exports.handler = async (event) => {
  if (event && event.blobs) {
    const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    connectLambda({ ...event, headers });
  }
  const deadline = Date.now() + BUDGET_MS;
  const options = { retentionDays: retentionDays() };
  const live = openAdapter();
  const summary = await tracking.compact(live, { ...options, budgetMs: BUDGET_MS });
  if (isProductionDeploy()) {
    const old = openAdapter(OLD_STORE);
    // The copy goes before the old store's compaction, so it reads what settled a run ago rather than
    // files this run has just rewritten. Its failure must not stop that compaction.
    try {
      summary.copy = await tracking.copyHistory(old, live, { ...options, deadline });
    } catch (error) {
      console.warn("track-copy-failed", error && error.message);
    }
    if (Date.now() < deadline) summary.old = await tracking.compact(old, { ...options, budgetMs: deadline - Date.now() });
  }
  console.log("track-compact", JSON.stringify(summary));
  return { statusCode: 200, body: JSON.stringify(summary) };
};
