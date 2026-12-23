// Hourly: rebuild the community snapshot (overlay + score shards) from the report ledger so that
// requests never have to, then file any new conflicting-report issues. Schedule is in netlify.toml.
const { openStore } = require("./lib/community-store");
const { rebuildComputed } = require("./lib/community-computed");
const { escalateConflicts } = require("./lib/community-escalation");
const { pruneDailyCaps } = require("./lib/report-rate-limit");
const { originOf, makeFetchJson, makeGithubIssuePoster } = require("./lib/community-fetch");
const { isProductionDeploy } = require("./lib/deploy-context");

exports.handler = async (event) => {
  const store = openStore(event);
  const computed = await rebuildComputed(store, { fetchJson: makeFetchJson(event) });
  const escalated = await escalateConflicts(store, computed, { post: isProductionDeploy() ? makeGithubIssuePoster() : null, siteUrl: originOf(event) });
  // Best effort: old daily cap counters are only clutter, so a failure never fails the job.
  await pruneDailyCaps(store).catch((error) => console.log("community-prune-failed", error && error.message));
  console.log("community-rebuild", JSON.stringify({ reports: computed.reportCount, targets: Object.keys(computed.overlay).length, escalated }));
  return { statusCode: 200, body: JSON.stringify({ reports: computed.reportCount, escalated }) };
};
