// GET /api/admin/reports   Place report pins for the admin map's Reports layer. Admin only (Bearer password, or the
// signed-in dashboard's cookie with X-Requested-With: admin); 401 otherwise.
//
// Reads the pins stored by the last snapshot rebuild (lib/community-computed.js), never the ledger, so opening the
// layer costs one small read. 200 { generatedAt, pins: [...], unplaced, truncated, moved: [...] }:
// one pin per place with a known position, and a count of the places the snapshot has no position for. Fields are
// copied by name, so no device, account, note, photo or report id can leak whatever the stored blob holds.
const { openStore } = require("./lib/community-store");
const { loadAdminReports, movedRowsOf } = require("./lib/community-computed");
const { makeFetchJson } = require("./lib/community-fetch");
const { isAdminRequest } = require("./lib/admin-auth");

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const respond = (statusCode, body) => ({ statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) });

// Tests swap the store so nothing lands on disk.
let storeOverride = null;
exports.setStore = (store) => { storeOverride = store; };

const pinOf = (pin) => ({
  key: String(pin.key), lat: Number(pin.lat), lon: Number(pin.lon), status: String(pin.status), st: String(pin.st),
  outcome: String(pin.outcome), n: Number(pin.n) || 0, t: Number(pin.t) || 0,
});

exports.handler = async (event) => {
  if (event.httpMethod !== "GET") return { statusCode: 405, headers: { ...JSON_HEADERS, Allow: "GET" }, body: JSON.stringify({ error: "Method not allowed" }) };
  if (!isAdminRequest(event, process.env.ADMIN_PASSWORD || "")) return respond(401, { error: "Unauthorized" });
  try {
    const stored = await loadAdminReports(storeOverride || openStore(event), { fetchJson: makeFetchJson(event) }) || {};
    const pins = (Array.isArray(stored.pins) ? stored.pins : []).map(pinOf).filter((pin) => Number.isFinite(pin.lat) && Number.isFinite(pin.lon));
    return respond(200, { generatedAt: Number(stored.generatedAt) || 0, pins, unplaced: Number(stored.unplaced) || 0, truncated: Number(stored.truncated) || 0, moved: movedRowsOf(stored.moved) });
  } catch {
    return respond(503, { error: "Could not load the reports" });
  }
};
