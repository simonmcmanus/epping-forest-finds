// Hourly: delete reporters' positions older than 90 days (keeping the distances derived from them), then
// rebuild the community snapshot (overlay + score shards) from the report ledger so that requests never have
// to, then file any new conflicting-report issues. Schedule is in netlify.toml.
const { openStore } = require("./lib/community-store");
const { rebuildComputed } = require("./lib/community-computed");
const { purgeOldPositions } = require("./lib/community-position-purge");
const { escalateConflicts } = require("./lib/community-escalation");
const { originOf, makeFetchJson, makeGithubIssuePoster } = require("./lib/community-fetch");

// Tests swap the store so nothing lands on disk.
let storeOverride = null;
exports.setStore = (store) => { storeOverride = store; };

exports.handler = async (event) => {
  const store = storeOverride || openStore(event);
  const fetchJson = makeFetchJson(event);
  // A purge failure is logged and retried next hour; it must never stop the rebuild.
  let purge = null;
  try {
    purge = await purgeOldPositions(store, { fetchJson });
  } catch (error) {
    console.error("[community] position purge failed; retrying next run:", String((error && error.message) || error));
  }
  const computed = await rebuildComputed(store, { fetchJson });
  const escalated = await escalateConflicts(store, computed, { post: process.env.CONTEXT === "production" ? makeGithubIssuePoster() : null, siteUrl: originOf(event) });
  console.log("community-rebuild", JSON.stringify({ reports: computed.reportCount, targets: Object.keys(computed.overlay).length, escalated, purge }));
  return { statusCode: 200, body: JSON.stringify({ reports: computed.reportCount, escalated }) };
};
