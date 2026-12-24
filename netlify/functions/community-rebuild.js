// GET|POST /api/community/rebuild  (admin: Authorization: Bearer <ADMIN_PASSWORD>)
// Rebuilds the community snapshot (overlay + score shards) right now instead of waiting for the hourly
// schedule. Handy when testing; safe to run as often as wanted.
const { openStore } = require("./lib/community-store");
const { rebuildComputed } = require("./lib/community-computed");
const { escalateIfEnabled } = require("./lib/community-escalation");
const { originOf, makeFetchJson } = require("./lib/community-fetch");

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const { isAdminRequest } = require("./lib/admin-auth");

exports.handler = async (event) => {
  if (!isAdminRequest(event, ADMIN_PASSWORD)) {
    return { statusCode: 401, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "Unauthorized" }) };
  }
  const store = openStore(event);
  const computed = await rebuildComputed(store, { fetchJson: makeFetchJson(event) });
  // Off unless switched on, and never off the production deploy; the answer then counts what is waiting.
  const escalated = await escalateIfEnabled(store, computed, { siteUrl: originOf(event) });
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify({ rebuilt: true, reports: computed.reportCount, targets: Object.keys(computed.overlay).length, generatedAt: computed.generatedAt, escalated }),
  };
};
