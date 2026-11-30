// Pure consensus + scoring for community reports (see spec/spec-community.md). No I/O, so the
// same code runs in the Netlify functions and in the unit tests.
//
// A report: { id, deviceId, kind: "tree"|"place", target, status, targetLat, targetLon,
//             lat, lon (reporter's GPS, optional), newLat, newLon (MOVED), ts,
//             distance, accuracy (metres to the target and GPS accuracy, kept after lat/lon are purged),
//             adventureDistance (metres to the register tree, kept for adventure claims after the purge) }

const STATUSES = {
  tree: {
    VERIFIED: "confirm",
    NO_TAG_LIKELY_SAME: "question",
    NO_TAG_UNSURE: "question",
    DIFFERENT_TREE: "question",
    NOT_HERE: "question",
    MOVED: "question",
    NEW_TREE: "new",
  },
  place: {
    OPEN_CONFIRMED: "confirm",
    CLOSED: "question",
    MOVED: "question",
    RENAMED: "question",
    DETAILS_CHANGED: "question",
    WRONG_CATEGORY: "question",
    NEW_PLACE: "new",
  },
};

// Points that arrive after the fact (community-validation.js): a City of London register update that
// agrees with a report, a feedback / bug report that gets fixed, and a report that a business is
// wrong once a person has confirmed it.
const { POINTS, NEAR_METRES } = require("./community-points");
const { rulesFor, DEFAULT_AREA } = require("./community-trust-rules");
const REWARD_POINTS = { register: POINTS.register, fix: POINTS.fix, placeConfirmed: POINTS.placeConfirmed };

const NEW_MATCH_DECIMALS = 4; // ~11 m grid for "the same new place"
const NEW_TREE_MAX_ACCURACY_METRES = 30; // a new tree is only as good as the GPS fix it was reported from

// Own properties only: kind and status come from the caller, and "__proto__" or "constructor"
// must not resolve to something inherited.
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
function statusClass(kind, status) {
  if (typeof kind !== "string" || typeof status !== "string" || !has(STATUSES, kind)) return null;
  return has(STATUSES[kind], status) ? STATUSES[kind][status] : null;
}

// Ids and targets are used as object keys; refuse the few names that mean something to JavaScript.
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function distanceMetres(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(a));
}

// The distance kept after a report's raw position is deleted (community-position-purge.js). Rounded UP to
// 0.1 m, so "within NEAR_METRES" (a whole number of tenths) gives the same answer from the stored value as it
// did from the raw position. Null when either position is missing.
function storedDistance(lat1, lon1, lat2, lon2) {
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
  const raw = distanceMetres(lat1, lon1, lat2, lon2);
  let rounded = Math.ceil(raw * 10) / 10;
  if (rounded < raw) rounded = (Math.ceil(raw * 10) + 1) / 10; // floating point: never store less than the raw value
  return rounded;
}

// Returns null when the report is acceptable, otherwise a short reason.
function validateReport(r) {
  if (!r || typeof r !== "object") return "report must be an object";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(String(r.id || "")) || RESERVED_KEYS.has(r.id)) return "bad id";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(String(r.deviceId || "")) || RESERVED_KEYS.has(r.deviceId)) return "bad deviceId";
  const cls = statusClass(r.kind, r.status);
  if (!cls) return "unknown kind/status";
  if (cls === "new") {
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) return "new reports need a position";
    if (r.kind === "tree") {
      // The tag number identifies a new tree; the reporter must be standing at it with a good fix.
      if (!normalizeTag(r.tagNumber)) return "a new tree needs its tag number";
      if (!Number.isFinite(r.accuracy) || r.accuracy > NEW_TREE_MAX_ACCURACY_METRES) return "location is not accurate enough";
    }
  } else if (typeof r.target !== "string" || !/^(tree|place):\S{1,74}$/.test(r.target)) {
    return "bad target";
  }
  if (r.status === "MOVED" && (!Number.isFinite(r.newLat) || !Number.isFinite(r.newLon))) return "MOVED needs newLat/newLon";
  return null;
}

// A report counts as a check (points, consensus) only if the reporter was near the thing. A report
// with no reporter position cannot show that, so it does not count; it is still recorded and still
// reaches the admin and the City of London report's raw counts as feedback. Where the thing itself
// has no position (nothing to measure against) the report is kept. After the 90-day purge deletes the
// reporter's position, the distance stored with the report decides instead, so the result never changes.
function isNear(r) {
  if (!Number.isFinite(r.targetLat) || !Number.isFinite(r.targetLon)) return true;
  if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) return Number.isFinite(r.distance) && r.distance <= NEAR_METRES;
  return distanceMetres(r.lat, r.lon, r.targetLat, r.targetLon) <= NEAR_METRES;
}

// The adventure flag is only a claim from the browser. The score pass must verify the claim against
// the tree register, and always requires a real nearby GPS report. If the register is unavailable,
// fail closed: report coordinates are never a substitute for register-backed target data.
function isAdventureEligibleReport(r, adventureTargets = null) {
  if (!r || r.kind !== "tree" || r.status !== "VERIFIED" || r.adventure !== true) return false;
  if (!/^tree:\d+$/.test(String(r.target || ""))) return false;
  const hasPosition = Number.isFinite(r.lat) && Number.isFinite(r.lon);
  // After the purge only the distance to the register tree, measured before the position went, is left.
  if (!hasPosition && !Number.isFinite(r.adventureDistance)) return false;
  if (!(adventureTargets instanceof Map)) return false;
  const registered = adventureTargets.get(r.target);
  if (!registered) return false;
  const targetLat = registered.lat;
  const targetLon = registered.lon;
  if (!Number.isFinite(targetLat) || !Number.isFinite(targetLon)) return false;
  if (!hasPosition) return r.adventureDistance <= NEAR_METRES;
  return distanceMetres(r.lat, r.lon, targetLat, targetLon) <= NEAR_METRES;
}

// "0" is the placeholder tag on thousands of untagged register entries, so it names nothing.
function normalizeTag(value) {
  const tag = String(value == null ? "" : value).trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  return tag && tag !== "0" && tag.length <= 20 ? tag : "";
}

// A new tree is the same tree when its tag number matches; other new places match on position.
function newKey(r) {
  const tag = r.kind === "tree" ? normalizeTag(r.tagNumber) : "";
  if (tag) return `new:tree:tag:${tag}`;
  return `new:${r.kind}:${r.lat.toFixed(NEW_MATCH_DECIMALS)},${r.lon.toFixed(NEW_MATCH_DECIMALS)}`;
}

function targetOf(r) {
  return statusClass(r.kind, r.status) === "new" ? newKey(r) : r.target;
}

// Latest report per (device, target): a device can change its mind but only ever counts once.
// `voterOf` maps a device id to who it counts as: devices linked to one account are one voice, so one
// person cannot be several independent reporters by signing the same account in on several devices.
// Anonymous devices stay separate voices (nothing says they belong to one person).
function latestPerDevice(reports, voterOf = (id) => id) {
  const latest = new Map();
  for (const r of reports) {
    const key = `${voterOf(r.deviceId)}|${targetOf(r)}`;
    const prev = latest.get(key);
    if (!prev || (r.ts || 0) >= (prev.ts || 0)) latest.set(key, r);
  }
  return [...latest.values()];
}

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0] || [null, 0];
}

// Which near confirmations count (spec-community.md, "Beta trust"). The first check counts; a check by a
// different person counts only when the server received it at least `confirmWaitMs` after the first. The
// target is "confirmed" (Verified by 2 people) once `confirmationsNeeded` such checks exist. `counted` holds
// the report ids that count: the overlay's `n` is its size, and only they earn the confirmation point.
// `confirms` is each person's latest near check; `firstAt(r)` is when that person first checked it nearby,
// so the first person checking again later does not move "the first report" forward.
function confirmationTally(confirms, voterOf, rules, firstAt = (r) => r.ts || 0) {
  if (!confirms.length) return { confirmed: false, counted: new Set() };
  const ordered = [...confirms].sort((a, b) => firstAt(a) - firstAt(b) || String(a.id).localeCompare(String(b.id)));
  const first = ordered[0];
  const wait = Number.isFinite(rules.confirmWaitMs) && rules.confirmWaitMs > 0 ? rules.confirmWaitMs : 0;
  const needed = Number.isInteger(rules.confirmationsNeeded) && rules.confirmationsNeeded > 0 ? rules.confirmationsNeeded : 1;
  const later = ordered.slice(1).filter((r) => voterOf(r.deviceId) !== voterOf(first.deviceId) && (r.ts || 0) >= firstAt(first) + wait);
  const confirmed = later.length >= needed;
  return { confirmed, counted: new Set([first.id, ...(confirmed ? later.map((r) => r.id) : [])]) };
}

// -> { overlay: { [target]: {s,st,n,t,...} }, conflicts: [target], scores: { [deviceId]: {...} } }
// `owners` (optional): deviceId -> account key for devices linked to an account (lib/community-account.js).
// `rules` (optional): the area's trust rules (community-trust-rules.js); the beta area's by default.
function computeCommunityState(reports, validations = [], owners = null, { adventureTargets = null, adventureReportIds = null, rules = rulesFor(DEFAULT_AREA) } = {}) {
  const valid = reports.filter((r) => !validateReport(r));
  const voterOf = (deviceId) => (owners && owners[deviceId]) || deviceId;
  const latest = latestPerDevice(valid, voterOf);
  // When each person first checked each target nearby (server time), for the trust rules' wait.
  const firstConfirmAt = new Map();
  for (const r of valid) {
    if (statusClass(r.kind, r.status) !== "confirm" || !isNear(r)) continue;
    const key = `${voterOf(r.deviceId)}|${targetOf(r)}`;
    if (!firstConfirmAt.has(key) || (r.ts || 0) < firstConfirmAt.get(key)) firstConfirmAt.set(key, r.ts || 0);
  }
  const firstAt = (r) => firstConfirmAt.get(`${voterOf(r.deviceId)}|${targetOf(r)}`) ?? (r.ts || 0);
  const byTarget = new Map();
  for (const r of latest) {
    const key = targetOf(r);
    if (!byTarget.has(key)) byTarget.set(key, []);
    byTarget.get(key).push(r);
  }

  // Null-prototype maps: they are keyed by ids and targets that came from callers.
  const overlay = Object.create(null);
  const conflicts = [];
  const conflictDetails = [];
  const resolved = new Map(); // target -> {s, st}
  const tallies = new Map(); // target -> confirmationTally()
  for (const [target, list] of byTarget) {
    const near = list.filter(isNear);
    const t = Math.max(...list.map((r) => r.ts || 0));
    if (target.startsWith("new:")) {
      const sample = near[0] || list[0];
      overlay[target] = {
        s: near.length >= 2 ? "new-confirmed" : "new",
        st: sample.status,
        n: near.length,
        ...(sample.tagNumber ? { tag: String(sample.tagNumber).trim().slice(0, 20) } : {}),
        lat: Number(sample.lat.toFixed(6)),
        lon: Number(sample.lon.toFixed(6)),
        t,
      };
      resolved.set(target, { s: overlay[target].s });
      continue;
    }
    const confirms = near.filter((r) => statusClass(r.kind, r.status) === "confirm");
    const questions = near.filter((r) => statusClass(r.kind, r.status) === "question");
    const tally = confirmationTally(confirms, voterOf, rules, firstAt);
    tallies.set(target, tally);
    const [topStatus, topCount] = mostCommon(questions.map((r) => r.status));
    if (questions.length >= 2 && topCount >= 2 && questions.length > confirms.length) {
      const entry = { s: "questioned", st: topStatus, n: topCount, t };
      const at = list.find((r) => Number.isFinite(r.targetLat) && Number.isFinite(r.targetLon));
      if (at) { entry.tlat = Number(at.targetLat.toFixed(6)); entry.tlon = Number(at.targetLon.toFixed(6)); }
      if (topStatus === "MOVED") {
        const moved = questions.filter((r) => r.status === "MOVED");
        entry.lat = Number((moved.reduce((a, r) => a + r.newLat, 0) / moved.length).toFixed(6));
        entry.lon = Number((moved.reduce((a, r) => a + r.newLon, 0) / moved.length).toFixed(6));
      }
      overlay[target] = entry;
      resolved.set(target, { s: "questioned", st: topStatus });
    } else if (confirms.length && questions.length) {
      conflicts.push(target);
      const counts = Object.create(null);
      for (const r of near) counts[r.status] = (counts[r.status] || 0) + 1;
      const at = list.find((r) => Number.isFinite(r.targetLat) && Number.isFinite(r.targetLon));
      conflictDetails.push({ target, counts, t, ...(at ? { tlat: Number(at.targetLat.toFixed(6)), tlon: Number(at.targetLon.toFixed(6)) } : {}) });
    } else if (confirms.length) {
      overlay[target] = { s: tally.confirmed ? "confirmed" : "verified", n: tally.counted.size, t };
      resolved.set(target, { s: "verified" });
    }
  }

  // Scores. Verify = 1 point at once; +1 when an independent person agrees under the trust rules (a day
  // later in the beta), for the checks that count towards that. New find = 1,
  // +3 once a second device finds it. A question that the community upheld = 2.
  const scores = Object.create(null);
  const adventureAwarded = new Set();
  const adventureReports = new Set();
  for (const r of [...latest].sort((a, b) => (a.ts || 0) - (b.ts || 0) || String(a.id).localeCompare(String(b.id)))) {
    const voter = voterOf(r.deviceId);
    const eligible = adventureReportIds instanceof Set
      ? adventureReportIds.has(r.id)
      : isAdventureEligibleReport(r, adventureTargets);
    if (!adventureAwarded.has(voter) && eligible) {
      adventureAwarded.add(voter);
      adventureReports.add(r.id);
    }
  }
  const ensure = (id) => (scores[id] ||= { points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0 });
  for (const [target, list] of byTarget) {
    const near = list.filter(isNear);
    for (const r of list) {
      const score = ensure(r.deviceId);
      score.reports += 1;
      if (!isNear(r)) continue; // no points for a report made from far away
      const cls = statusClass(r.kind, r.status);
      if (cls === "confirm" && r.kind === "place") {
        continue; // confirming a place scores nothing; only a confirmed report of a wrong business does
      } else if (cls === "confirm") {
        score.verified += 1;
        score.points += adventureReports.has(r.id) ? POINTS.adventure : POINTS.verify;
        const tally = tallies.get(target);
        if (tally && tally.confirmed && tally.counted.has(r.id)) {
          score.confirmed += 1;
          score.points += POINTS.verifyConfirmed;
        }
      } else if (cls === "new") {
        score.points += POINTS.newTree;
        if (near.some((o) => voterOf(o.deviceId) !== voterOf(r.deviceId))) {
          score.confirmed += 1;
          score.points += POINTS.newTreeSecondFinder;
        }
      } else if (cls === "question") {
        const res = resolved.get(target);
        if (res && res.s === "questioned" && res.st === r.status) {
          score.confirmed += 1;
          score.points += POINTS.correction;
        }
      }
    }
  }
  // Rewards that arrived later. A register update that agrees with a report also resolves it: the
  // register now says what walkers found, so the "questioned" note and the pending new tree go.
  const rewards = { register: 0, fix: 0, placeConfirmed: 0 };
  for (const item of validations) {
    const points = REWARD_POINTS[item.kind];
    if (!points || !item.deviceId) continue;
    const score = ensure(item.deviceId);
    score.points += points;
    rewards[item.kind] += 1;
    if (item.kind === "register") {
      score.validated += 1;
      const entry = overlay[item.target];
      if (entry && (entry.s === "new" || entry.s === "new-confirmed" || entry.st === item.status)) delete overlay[item.target];
    } else {
      score.fixed += 1;
    }
  }
  return { overlay, conflicts, conflictDetails, scores, rewards, adventureReports: [...adventureReports] };
}

// What a contributor sees against one of their own reports, from the hourly snapshot.
// The key a report is filed under in the overlay, the conflict list and the register validations. A new
// tree has no `target` of its own (it is stored with target undefined), so it is keyed by its tag.
function canonicalTarget(report) {
  if (statusClass(report.kind, report.status) === "new" && Number.isFinite(report.lat) && Number.isFinite(report.lon)) return newKey(report);
  return report.target;
}

function reportOutcome(report, entry, conflicts, validatedKeys) {
  if (report.kind === "tree" && !isNear(report)) return "far";
  const target = canonicalTarget(report);
  if (validatedKeys && validatedKeys.has(`${report.deviceId}|${target}|${report.status}`)) return "validated";
  if (conflicts.includes(target)) return "review";
  const cls = statusClass(report.kind, report.status);
  if (!entry) return "pending";
  if (cls === "new") return entry.s === "new-confirmed" ? "confirmed" : "pending";
  if (cls === "confirm") return entry.s === "confirmed" ? "confirmed" : "pending";
  if (cls === "question") return entry.s === "questioned" && entry.st === report.status ? "confirmed" : "pending";
  return "pending";
}

// Admin usage numbers (spec-admin.md): how many people are using the feature and what they say.
// `voidedIds` (optional): report ids a moderation batch voided (community-moderation.js). They are left out of
// every figure and counted as `voided`.
function communityAdminStats(reports, state, now = Date.now(), { voidedIds = null } = {}) {
  const isVoided = (r) => voidedIds instanceof Set && voidedIds.has(r.id);
  const recorded = reports.filter((r) => !validateReport(r));
  const valid = recorded.filter((r) => !isVoided(r));
  const devices = new Set(valid.map((r) => r.deviceId));
  const dayMs = 24 * 60 * 60 * 1000;
  const activeSince = (days) => new Set(valid.filter((r) => now - (r.ts || 0) <= days * dayMs).map((r) => r.deviceId)).size;
  const byStatus = Object.create(null);
  const perDay = Object.create(null);
  for (const r of valid) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    const day = new Date(r.ts || 0).toISOString().slice(0, 10);
    perDay[day] = (perDay[day] || 0) + 1;
  }
  const entries = Object.values(state.overlay);
  const points = Object.values(state.scores).map((s) => s.points);
  return {
    reports: valid.length,
    voided: recorded.length - valid.length,
    devices: devices.size,
    activeDevices7d: activeSince(7),
    activeDevices1d: activeSince(1),
    byStatus,
    perDay,
    questioned: entries.filter((e) => e.s === "questioned").length,
    verified: entries.filter((e) => e.s === "verified" || e.s === "confirmed").length,
    newTreesUnconfirmed: entries.filter((e) => e.s === "new").length,
    newTreesConfirmed: entries.filter((e) => e.s === "new-confirmed").length,
    conflicts: state.conflicts.length,
    totalPoints: points.reduce((a, b) => a + b, 0),
  };
}

module.exports = { storedDistance, confirmationTally, canonicalTarget, isNear, isAdventureEligibleReport, REWARD_POINTS, normalizeTag, reportOutcome, communityAdminStats, STATUSES, NEAR_METRES, statusClass, validateReport, computeCommunityState, distanceMetres };
