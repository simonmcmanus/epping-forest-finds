// Rewards that arrive after the fact (spec-community.md, "Rewards"):
//  - register: the City of London's next Veteran Tree Register update agrees with a report -> 10 points
//  - fix: a feedback / bug report issue is closed as completed -> 1 point
//  - placeConfirmed: a report that a business is wrong is closed as completed after review -> 3 points
// Pure checks live here; runValidation() wires them to the register, the report ledger and GitHub.
const { validateReport, isNear, normalizeTag, distanceMetres, REWARD_POINTS, registerTargetOf } = require("./community-consensus");
const { readStrict, updateKey } = require("./community-store");
const { rebuildComputed } = require("./community-computed");
const { loadLedger } = require("./community-ledger");
const { loadIgnoredDevices } = require("./community-coins");

const { MOVED_TO_REPORTED_METRES, NEAR_METRES } = require("./community-points"); // ...and now be this close to where the reporter stood
const POINTS = REWARD_POINTS;
const MOVED_FROM_LISTED_METRES = 10; // the register's position must have changed by at least this...
const OFFSET_SHIFT_METRES = 3; // a pin-off report asks for a small change, so a smaller shift counts

const recordOf = (target) => String(target || "").replace(/^tree:/, "");

const REGISTER_SNAPSHOT_KEY = "register-snapshot";

// register, previous: { hasRecord(rn), record(rn) -> {lat, lon} | null, hasTag(tag) }
// A register reward needs the register to have changed in the way the report says. `previous` is the register as it
// was before this update: a new tree pays only if its tag was not in it and is now, a removed tree only if the
// record was in it and is gone, a moved tree only if the record's position changed. Without a previous register
// there is nothing to compare, so nothing is paid (the first run only records one).
// A report only counts if it was made at or before `cutoff` (runValidation passes the last time the old
// register was still seen unchanged), so nobody can claim a reward by posting what an already-published
// register says.
function validateAgainstRegister(reports, register, cutoff, previous = null) {
  if (!previous) return [];
  const found = new Map();
  for (const r of reports) {
    if (validateReport(r)) continue;
    if (r.kind !== "tree" || !(r.ts <= cutoff)) continue;
    // A report earns the register reward only if it counts as a check: made from beside the tree (and, for a
    // moved or new tree, with a usable fix). A far or location-less report is feedback, not evidence.
    if (!isNear(r)) continue;
    let reason = null;
    if (r.status === "NEW_TREE") {
      const tag = normalizeTag(r.tagNumber);
      if (register.hasTag(tag) && !previous.hasTag(tag)) reason = "its tag is now in the register";
    } else if (r.status === "NOT_HERE") {
      if (previous.hasRecord(recordOf(r.target)) && !register.hasRecord(recordOf(r.target))) reason = "the record was removed from the register";
    } else if (r.status === "MOVED") {
      const now = register.record(recordOf(r.target));
      const before = previous.record(recordOf(r.target));
      if (now && before && Number.isFinite(now.lat) && Number.isFinite(now.lon) && Number.isFinite(before.lat) && Number.isFinite(before.lon)
        && Number.isFinite(r.newLat) && Number.isFinite(r.newLon) && Number.isFinite(r.targetLat) && Number.isFinite(r.targetLon)
        && distanceMetres(now.lat, now.lon, before.lat, before.lon) >= MOVED_FROM_LISTED_METRES
        && distanceMetres(now.lat, now.lon, r.targetLat, r.targetLon) >= MOVED_FROM_LISTED_METRES
        && distanceMetres(now.lat, now.lon, r.newLat, r.newLon) <= MOVED_TO_REPORTED_METRES) {
        reason = "the register now places it where the reporter found it";
      }
    }
    else if (r.status === "VERIFIED_OFFSET") {
      // The pin moved towards where the reporter stood, and now sits within the check zone of it.
      const now = register.record(recordOf(r.target));
      const before = previous.record(recordOf(r.target));
      if (now && before && [now.lat, now.lon, before.lat, before.lon].every(Number.isFinite)
        && distanceMetres(now.lat, now.lon, before.lat, before.lon) >= OFFSET_SHIFT_METRES
        && distanceMetres(now.lat, now.lon, r.newLat, r.newLon) < distanceMetres(before.lat, before.lon, r.newLat, r.newLon)
        && distanceMetres(now.lat, now.lon, r.newLat, r.newLon) <= NEAR_METRES) {
        reason = "the register pin moved to where the reporter found it";
      }
    }
    if (!reason) continue;
    // A new tree is one thing whatever `target` the report carried: its reward is keyed by its tag alone.
    const isNew = r.status === "NEW_TREE";
    const target = isNew ? `new:tree:tag:${normalizeTag(r.tagNumber)}` : r.target;
    const key = `${r.deviceId}|${target}|${r.status}`;
    if (!found.has(key)) found.set(key, { kind: "register", deviceId: r.deviceId, target, ...(isNew ? { tag: normalizeTag(r.tagNumber) } : {}), status: r.status, reason, at: cutoff });
  }
  return [...found.values()];
}

// Builds the lookups validateAgainstRegister needs from the public tree chunks.
async function loadRegister(fetchJson) {
  const index = await fetchJson("data/trees/index.json");
  const records = new Map();
  const tags = new Set();
  await Promise.all((index.chunks || []).map(async (chunk) => {
    const data = await fetchJson(chunk.url);
    for (const tree of data.trees || []) {
      const loc = tree.location && tree.location.wgs84 ? tree.location.wgs84 : {};
      const lat = tree.latitude ?? loc.latitude;
      const lon = tree.longitude ?? loc.longitude;
      records.set(String(tree.recordNumber), { lat, lon });
      const tag = normalizeTag(tree.tagNumber);
      if (tag) tags.add(tag);
    }
  }));
  return {
    signature: `${index.generatedAt}|${index.sourceGeneratedAt}|${index.recordCount}`,
    hasRecord: (rn) => records.has(String(rn)),
    record: (rn) => records.get(String(rn)) || null,
    hasTag: (tag) => Boolean(tag) && tags.has(tag),
    // The compact copy kept as the "before" for the next update: tags, and each record's position.
    snapshot() {
      const positions = {};
      for (const [rn, at] of records) positions[rn] = [Number.isFinite(at.lat) ? Number(at.lat) : null, Number.isFinite(at.lon) ? Number(at.lon) : null];
      return { signature: this.signature, tags: [...tags], records: positions };
    },
  };
}

// The register as a stored snapshot saw it, with the same lookups loadRegister gives.
function registerFromSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.tags) || !snapshot.records || typeof snapshot.records !== "object") return null;
  const tags = new Set(snapshot.tags);
  const has = (rn) => Object.prototype.hasOwnProperty.call(snapshot.records, String(rn));
  return {
    signature: snapshot.signature,
    hasRecord: has,
    record: (rn) => {
      if (!has(rn)) return null;
      const [lat, lon] = snapshot.records[String(rn)] || [];
      return { lat: lat ?? NaN, lon: lon ?? NaN };
    },
    hasTag: (tag) => Boolean(tag) && tags.has(tag),
  };
}

const REF_PATTERN = /reporter-ref:([a-f0-9]{16,64})/g;
const refsIn = (text) => [...String(text || "").matchAll(REF_PATTERN)].map((m) => m[1]);

// Closed-as-completed `user-report` issues -> rewards for whoever reported them (the first reporter
// and anyone whose later report was added as a comment). `github(path)` resolves parsed JSON.
async function rewardsFromIssues(state, github, resolveRef, now = Date.now()) {
  const processed = state.processedIssues || {};
  const since = state.issuesSince ? `&since=${encodeURIComponent(state.issuesSince)}` : "";
  const issues = await github(`/issues?state=closed&labels=user-report&sort=updated&direction=desc&per_page=100${since}`);
  const items = [];
  for (const issue of Array.isArray(issues) ? issues : []) {
    if (issue.pull_request || issue.state_reason !== "completed" || processed[issue.number]) continue;
    const labels = (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name));
    const comments = issue.comments > 0 ? await github(`/issues/${issue.number}/comments?per_page=100`).catch(() => []) : [];
    const refs = new Set([...refsIn(issue.body), ...(comments || []).flatMap((c) => refsIn(c.body))]);
    const devices = new Set();
    for (const ref of refs) {
      const deviceId = await resolveRef(ref);
      if (deviceId) devices.add(deviceId);
    }
    for (const deviceId of devices) {
      items.push({ kind: labels.includes("place-check") ? "placeConfirmed" : "fix", deviceId, issue: issue.number, at: Date.parse(issue.closed_at) || now });
    }
    processed[issue.number] = 1;
  }
  const keep = Object.keys(processed).slice(-5000);
  state.processedIssues = Object.fromEntries(keep.map((k) => [k, 1]));
  state.issuesSince = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  return items;
}

// The identity of a reward: a register reward is per device, record and status; an issue reward per device and issue.
function itemKey(item) {
  return item.kind === "register"
    ? `register|${item.deviceId}|${registerTargetOf(item)}|${item.status}`
    : `${item.kind}|${item.deviceId}|${item.issue}`;
}

// Combines two saved versions of the validation state without losing either one's rewards. Items are the union
// (by identity). The register signature comes from whichever version checked the register most recently.
function mergeValidationStates(a, b) {
  const items = new Map();
  for (const item of [...(a.items || []), ...(b.items || [])]) items.set(itemKey(item), item);
  const newer = (a.lastRegisterCheckAt || 0) >= (b.lastRegisterCheckAt || 0) ? a : b;
  return {
    ...a,
    ...b,
    items: [...items.values()],
    register: newer.register || null,
    lastRegisterCheckAt: Math.max(a.lastRegisterCheckAt || 0, b.lastRegisterCheckAt || 0) || undefined,
    lastRunAt: Math.max(a.lastRunAt || 0, b.lastRunAt || 0) || undefined,
    processedIssues: { ...(a.processedIssues || {}), ...(b.processedIssues || {}) },
  };
}

// One full pass. `deps`: { store, fetchJson, github|null, now }. Safe to run as often as wanted.
async function runValidation(deps) {
  const { store, fetchJson, github } = deps;
  const now = deps.now || Date.now();
  // Strict reads: a failed read ends the run (nothing is saved) instead of reading as "no rewards yet", which the
  // save below would write back over every reward there is.
  const state = (await readStrict(store, "validations")) || { items: [], register: null, processedIssues: {} };
  state.items = state.items || [];
  const previousRegister = registerFromSnapshot(await readStrict(store, REGISTER_SNAPSHOT_KEY));
  let snapshotToSave = null; // the register this run read, kept (with its signature) as the "before" for the next update
  const summary = { registerChecked: false, baseline: false, newRegisterRewards: 0, issueRewards: 0 };
  const has = (item) => state.items.some((x) => itemKey(x) === itemKey(item));

  try {
    const register = await loadRegister(fetchJson);
    summary.registerChecked = true;
    // The stored copy (which carries its own signature) is the source of truth for the register this system last
    // finished handling, so a run whose copy was not saved sees the change again (the reward itself is deduped by
    // `has()`).
    const changed = !previousRegister || previousRegister.signature !== register.signature || !state.register || state.register.signature !== register.signature;
    if (!state.register) {
      state.register = { signature: register.signature, seenAt: now }; // baseline: nothing to compare against yet
      summary.baseline = true;
      state.lastRegisterCheckAt = now;
    } else if (state.register.signature !== register.signature) {
      const reports = await loadLedger(store);
      // Only reports made before the register could have changed count. The change happened somewhere
      // between the last run that read the register (which still saw the old one) and now, so that run is the
      // safe cutoff: anyone waiting for an update and then posting what it says falls after it. A run whose
      // register read failed never saw either version, so it is not that run. The very first sighting of a
      // register (`seenAt`) is the fallback for state written before checks were stamped.
      const cutoff = state.lastRegisterCheckAt || state.register.seenAt || now;
      // With no earlier copy of the register (the first run since it is kept) nothing can be said to have changed.
      for (const item of validateAgainstRegister(reports, register, cutoff, previousRegister)) {
        if (!has(item)) { state.items.push(item); summary.newRegisterRewards += 1; }
      }
      state.register = { signature: register.signature, seenAt: now };
    }
    // Only a check that read the register counts as having seen it. A failed read leaves this where it was,
    // so the next successful check still uses the last time the old register was really seen as its cutoff.
    state.lastRegisterCheckAt = now;
    if (changed) snapshotToSave = register.snapshot(); // only once this run has handled the change
  } catch (error) {
    summary.registerError = String(error.message || error);
  }

  if (github) {
    try {
      const rewards = await rewardsFromIssues(state, github, async (ref) => {
        const record = await store.get(`refs/${ref}`);
        return record && !record.erased && record.deviceId; // `erased`: awaiting an unfinished data deletion
      }, now);
      for (const item of rewards) if (!has(item)) { state.items.push(item); summary.issueRewards += 1; }
    } catch (error) {
      summary.issueError = String(error.message || error);
    }
  }

  state.lastRunAt = now;
  // Another run or a data deletion may have saved while this one was reading the register. Merge with what is stored
  // now, with the store's compare-and-set (the merge re-runs on the fresh value), so no reward either run found is lost.
  await updateKey(store, "validations", async (latest) => {
    const merged = mergeValidationStates(latest || {}, state);
    // This run's copy may predate a data deletion, so a device deleted since it began is left out.
    const deleted = await loadIgnoredDevices(store, now);
    merged.items = merged.items.filter((item) => !deleted.has(item.deviceId));
    return merged;
  });
  // The register copy is saved after the rewards it produced are kept. The copy is the "before" for the next
  // update, so a crash between the two saves leaves the old copy, so the next run finds the change again; the
  // validations have already saved, so its signature matches and the reward derivation is skipped, and only the snapshot
  // is rewritten. The other order would lose the rewards (the copy would already read as the new register).
  if (snapshotToSave) await store.put(REGISTER_SNAPSHOT_KEY, snapshotToSave);
  // A failed register read must leave the previous computed snapshot in place. Rebuilding here
  // would either fail again or publish scores with adventure rewards stripped from them.
  if (!summary.registerError) await rebuildComputed(store, { fetchJson }); // so the overlay and scores include the new rewards at once
  return summary;
}

module.exports = { POINTS, REGISTER_SNAPSHOT_KEY, registerFromSnapshot, validateAgainstRegister, loadRegister, rewardsFromIssues, runValidation, refsIn, mergeValidationStates };
