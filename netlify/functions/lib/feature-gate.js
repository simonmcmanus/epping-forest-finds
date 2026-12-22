// The community store handle shared by the beta endpoints (features, beta codes, redeem) and tracking.
const { openStore } = require("./community-store");

// Tests hand in a store of their own so nothing touches disk or Blobs.
let storeOverride = null;
function setStore(store) { storeOverride = store; }
function storeFor(event) { return storeOverride || openStore(event); }

module.exports = { storeFor, setStore };
