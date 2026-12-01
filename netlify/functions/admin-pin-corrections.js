// GET /api/admin/pin-corrections   Trees walkers say are a little off ("pin corrections"). Admin only (Bearer password,
// or the signed-in dashboard's cookie with X-Requested-With: admin); 401 otherwise, 405 for other methods.
//
// Reads the rows stored by the last snapshot rebuild (lib/community-computed.js), never the ledger.
// 200 { generatedAt, rows: [...], truncated }. Fields are copied by name, so no device, account, note, photo
// or report id can leak whatever the stored blob holds.
const { openStore } = require("./lib/community-store");
const { loadAdminPinCorrections } = require("./lib/community-computed");
const { makeFetchJson } = require("./lib/community-fetch");
const { isAdminRequest } = require("./lib/admin-auth");

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const respond = (statusCode, body) => ({ statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) });

// Tests swap the store so nothing lands on disk.
let storeOverride = null;
exports.setStore = (store) => { storeOverride = store; };

const num = (value) => Number(value) || 0;
const rowOf = (row) => ({
  key: String(row.key), listedLat: Number(row.listedLat), listedLon: Number(row.listedLon),
  reportedLat: Number(row.reportedLat), reportedLon: Number(row.reportedLon), offsetMetres: num(row.offsetMetres),
  n: num(row.n), verifiers: num(row.verifiers), accuracyMetres: num(row.accuracyMetres), t: num(row.t),
});

exports.handler = async (event) => {
  if (event.httpMethod !== "GET") return { statusCode: 405, headers: { ...JSON_HEADERS, Allow: "GET" }, body: JSON.stringify({ error: "Method not allowed" }) };
  if (!isAdminRequest(event, process.env.ADMIN_PASSWORD || "")) return respond(401, { error: "Unauthorized" });
  try {
    const stored = await loadAdminPinCorrections(storeOverride || openStore(event), { fetchJson: makeFetchJson(event) }) || {};
    const rows = (Array.isArray(stored.rows) ? stored.rows : []).map(rowOf)
      .filter((row) => [row.listedLat, row.listedLon, row.reportedLat, row.reportedLon].every(Number.isFinite));
    return respond(200, { generatedAt: num(stored.generatedAt), rows, truncated: num(stored.truncated) });
  } catch {
    return respond(503, { error: "Could not load the pin corrections" });
  }
};
