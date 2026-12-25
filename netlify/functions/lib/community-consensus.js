// Pure consensus + scoring for community reports (see spec/spec-community.md). No I/O, so the
// same code runs in the Netlify functions and in the unit tests.
//
// A report: { id, deviceId, kind: "tree"|"place", target, status, targetLat, targetLon,
//             lat, lon (reporter's GPS, optional), newLat, newLon (MOVED, VERIFIED_OFFSET), ts }

const STATUSES = {
  tree: {
    VERIFIED: "confirm",
    VERIFIED_OFFSET: "confirm", // there, but the listed pin is a little off; newLat/newLon is the reporter's fix
    NO_TAG_LIKELY_SAME: "question",
    NO_TAG_UNSURE: "question",
    DIFFERENT_TREE: "question",
    NOT_HERE: "question",
    MOVED: "question",
    // A second walker at the REPORTED spot of a moved tree. Evidence for the MOVED claim only: it is
    // neither a verify nor a question, so it never makes a verified entry or a conflict.
    MOVED_CONFIRMED: "moved-confirm",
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
const { POINTS, NEAR_METRES, PLACE_NEAR_METRES, MOVED_TO_REPORTED_METRES, MOVED_MAX_METRES, MOVED_CONFIRM_PAID_MAX, FOREST_BOX } = require("./community-points");
const { isDeviceId } = require("./device-id");
const REWARD_POINTS = { register: POINTS.register, fix: POINTS.fix, placeConfirmed: POINTS.placeConfirmed };

const NEW_MATCH_DECIMALS = 4; // ~11 m grid for "the same new place"
const NEW_TREE_MAX_ACCURACY_METRES = 30; // a new tree is only as good as the GPS fix it was reported from
const OFFSET_MAX_METRES = MOVED_TO_REPORTED_METRES;
// A move is confirmed, and drawn on the map, once this many people's claims all lie within NEAR_METRES of their
// average and reach the server over at least this long.
const MOVE_CONFIRM_PEOPLE = 3;
const MOVE_CONFIRM_SPAN_MS = 24 * 60 * 60 * 1000; // further than this from the listed pin is not "a little off"

// A pin-off report: a fix accurate to 30 m, standing at the spot it reports, which is close to the listed pin.
function offsetProblem(r) {
  if (![r.lat, r.lon].every(Number.isFinite)) return "VERIFIED_OFFSET needs your position";
  if (![r.newLat, r.newLon].every(Number.isFinite)) return "VERIFIED_OFFSET needs newLat/newLon";
  if (!(Number.isFinite(r.accuracy) && r.accuracy <= NEW_TREE_MAX_ACCURACY_METRES)) return "location is not accurate enough";
  if (distanceMetres(r.lat, r.lon, r.newLat, r.newLon) > NEAR_METRES) return "newLat/newLon must be where you are";
  if (distanceMetres(r.targetLat, r.targetLon, r.newLat, r.newLon) > OFFSET_MAX_METRES) return "too far from the listed position";
  return null;
}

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

// Returns null when the report is acceptable, otherwise a short reason.
function validateReport(r) {
  if (!r || typeof r !== "object") return "report must be an object";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(String(r.id || "")) || RESERVED_KEYS.has(r.id)) return "bad id";
  if (!isDeviceId(r.deviceId) || RESERVED_KEYS.has(r.deviceId)) return "bad deviceId";
  const cls = statusClass(r.kind, r.status);
  if (!cls) return "unknown kind/status";
  // Accuracy is optional, but when sent it is a finite, non-negative number (never a boolean).
  if (r.accuracy !== undefined && (typeof r.accuracy !== "number" || !Number.isFinite(r.accuracy) || r.accuracy < 0)) return "bad accuracy";
  // A real GPS fix never reports exactly 0 m; spoofing tools do. Every status that earns something from the
  // reporter's position (new, verify, question, moved, moved-confirm) is refused with it.
  if (r.accuracy === 0) return "bad accuracy";
  if (cls === "new") {
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) return "new reports need a position";
    if (r.kind === "tree") {
      // The tag number identifies a new tree; the reporter must be standing at it with a good fix.
      if (!normalizeTag(r.tagNumber)) return "a new tree needs its tag number";
      if (!Number.isFinite(r.accuracy) || r.accuracy > NEW_TREE_MAX_ACCURACY_METRES) return "location is not accurate enough";
    }
  } else if (typeof r.target !== "string" || !/^(tree|place):\S{1,120}$/.test(r.target)) {
    return "bad target";
  } else if (r.kind === "tree" && (!Number.isFinite(r.targetLat) || !Number.isFinite(r.targetLon))) {
    // The server holds no trusted tree position, so the 10 m check needs the one the reporter sent.
    return "a tree report needs the tree's position";
  }
  for (const [name, limit] of [["lat", 90], ["targetLat", 90], ["newLat", 90], ["lon", 180], ["targetLon", 180], ["newLon", 180]]) {
    if (Number.isFinite(r[name]) && Math.abs(r[name]) > limit) return "position out of range";
  }
  for (const [key, limit] of [["lat", 90], ["lon", 180], ["newLat", 90], ["newLon", 180], ["targetLat", 90], ["targetLon", 180]]) {
    if (r[key] != null && !(Number.isFinite(r[key]) && Math.abs(r[key]) <= limit)) return `${key} is out of range`;
  }
  if (r.kind === "tree" && r.status === "MOVED_CONFIRMED") {
    // The walker's own fix is the whole evidence, so it must be present, in the Forest, with an accuracy.
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) return "MOVED_CONFIRMED needs your position";
    if (r.lat < FOREST_BOX.minLat || r.lat > FOREST_BOX.maxLat || r.lon < FOREST_BOX.minLon || r.lon > FOREST_BOX.maxLon) return "MOVED_CONFIRMED position is outside the Forest";
    if (!Number.isFinite(r.accuracy)) return "MOVED_CONFIRMED needs a position accuracy";
  }
  if (r.kind === "tree" && r.status === "MOVED") {
    if (!Number.isFinite(r.newLat) || !Number.isFinite(r.newLon)) return "MOVED needs newLat/newLon";
    if (r.newLat < FOREST_BOX.minLat || r.newLat > FOREST_BOX.maxLat || r.newLon < FOREST_BOX.minLon || r.newLon > FOREST_BOX.maxLon) return "MOVED position is outside the Forest";
  } else if (r.status === "MOVED" && (!Number.isFinite(r.newLat) || !Number.isFinite(r.newLon))) {
    return "MOVED needs newLat/newLon";
  }
  if (r.kind === "tree" && r.status === "VERIFIED_OFFSET") return offsetProblem(r);
  return null;
}

// A report counts as a check (points, consensus) only if the reporter was near the thing. A report
// with no reporter position cannot show that, so it does not count; it is still recorded and still
// reaches the admin and the City of London report's raw counts as feedback. Where the thing itself
// has no position (nothing to measure against) the report is kept.
//
// A tree MOVED correction is the exception: the walker is by definition at the true spot, which may be
// well away from the listed one. It counts when the reporter's own position is within
// MOVED_TO_REPORTED_METRES of the spot they claim (newLat/newLon) with a finite accuracy of 30 m or
// better. With no reporter position, no accuracy, or standing elsewhere, it does not count. (Reach to
// the register's position is checked in computeCommunityState, which has the register.)
function isNear(r) {
  if (r.kind === "tree" && r.status === "MOVED_CONFIRMED") {
    // Standing at the reported spot, not the listed one: the reach to the reported spot is checked in
    // computeCommunityState, which knows the overlay entry. Here: a usable fix.
    return Number.isFinite(r.lat) && Number.isFinite(r.lon) && Number.isFinite(r.accuracy) && r.accuracy <= NEW_TREE_MAX_ACCURACY_METRES;
  }
  if (r.kind === "tree" && r.status === "MOVED") {
    if (![r.lat, r.lon, r.newLat, r.newLon].every(Number.isFinite)) return false;
    if (!(Number.isFinite(r.accuracy) && r.accuracy <= NEW_TREE_MAX_ACCURACY_METRES)) return false;
    return distanceMetres(r.lat, r.lon, r.newLat, r.newLon) <= MOVED_TO_REPORTED_METRES;
  }
  // The walker is at the true spot, which may be further than 10 m from the listed pin.
  if (r.kind === "tree" && r.status === "VERIFIED_OFFSET") return !offsetProblem(r);
  if (!Number.isFinite(r.targetLat) || !Number.isFinite(r.targetLon)) return true;
  if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) return false;
  return distanceMetres(r.lat, r.lon, r.targetLat, r.targetLon) <= (r.kind === "place" ? PLACE_NEAR_METRES : NEAR_METRES);
}

// The adventure flag is only a claim from the browser. The score pass must verify the claim against
// the tree register, and always requires a real nearby GPS report. If the register is unavailable,
// fail closed: report coordinates are never a substitute for register-backed target data.
function isAdventureEligibleReport(r, adventureTargets = null) {
  if (!r || r.kind !== "tree" || (r.status !== "VERIFIED" && r.status !== "VERIFIED_OFFSET") || r.adventure !== true) return false;
  if (!/^tree:\d+$/.test(String(r.target || ""))) return false;
  if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) return false;
  if (!(adventureTargets instanceof Map)) return false;
  const registered = adventureTargets.get(r.target);
  if (!registered) return false;
  const targetLat = registered.lat;
  const targetLon = registered.lon;
  if (!Number.isFinite(targetLat) || !Number.isFinite(targetLon)) return false;
  return distanceMetres(r.lat, r.lon, targetLat, targetLon) <= NEAR_METRES;
}

// "0" is the placeholder tag on thousands of untagged register entries, so it names nothing.
// Leading zeros are dropped: tags are printed "04404" and the register stores "4404" (the app's copy of this
// rule is normalizeTreeNumber, js/normalize.js). Reports keep the tag as it was typed.
function normalizeTag(value) {
  const tag = String(value == null ? "" : value).trim().toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^0+(?=[0-9])/, "");
  return tag && tag !== "0" && tag.length <= 20 ? tag : "";
}

// A new-tree key saved before leading zeros were dropped, in the form it is computed in now.
const canonicalTreeKey = (key) => String(key).replace(/(new:tree:tag:)0+(?=[0-9])/, "$1");

// A new tree is the same tree when its tag number matches; other new places match on position.
function newKey(r) {
  const tag = r.kind === "tree" ? normalizeTag(r.tagNumber) : "";
  if (tag) return `new:tree:tag:${tag}`;
  return `new:${r.kind}:${r.lat.toFixed(NEW_MATCH_DECIMALS)},${r.lon.toFixed(NEW_MATCH_DECIMALS)}`;
}

// Place targets (`place:<key>`) and walker-added places (`new:place:<lat>,<lon>`).
const isPlaceTarget = (target) => /^(new:)?place:/.test(String(target || ""));

function targetOf(r) {
  return statusClass(r.kind, r.status) === "new" ? newKey(r) : r.target;
}

// The largest group of MOVED claims (one per account, earliest first) that confirms a move, or null. `history` is
// every counted signed-in MOVED claim on the tree, so a person repeating their claim later does not restart the
// 24 hours; the 24 hours must separate reports by two different accounts.
function confirmedMove(claims, history, voterOf) {
  let best = null;
  for (const seed of claims) {
    const group = claims.filter((o) => distanceMetres(seed.newLat, seed.newLon, o.newLat, o.newLon) <= NEAR_METRES * 2);
    let lat;
    let lon;
    while (group.length >= MOVE_CONFIRM_PEOPLE) {
      lat = group.reduce((a, r) => a + r.newLat, 0) / group.length;
      lon = group.reduce((a, r) => a + r.newLon, 0) / group.length;
      const off = group.map((r) => distanceMetres(lat, lon, r.newLat, r.newLon));
      const worst = off.indexOf(Math.max(...off));
      if (off[worst] <= NEAR_METRES) break;
      group.splice(worst, 1);
    }
    if (group.length < MOVE_CONFIRM_PEOPLE || (best && group.length <= best.claims.length)) continue;
    const voices = new Set(group.map((r) => voterOf(r.deviceId)));
    const theirs = history.filter((r) => voices.has(voterOf(r.deviceId)) && distanceMetres(lat, lon, r.newLat, r.newLon) <= NEAR_METRES);
    const spanned = theirs.some((a) => theirs.some((b) => voterOf(a.deviceId) !== voterOf(b.deviceId) && (b.ts || 0) - (a.ts || 0) >= MOVE_CONFIRM_SPAN_MS));
    if (spanned) best = { claims: group, lat, lon };
  }
  return best;
}

// One per voice (the latest) of reports already about one thing, for counting people.
const onePerVoice = (reports, voterOf) => [...new Map([...reports].sort((a, b) => (a.ts || 0) - (b.ts || 0)).map((r) => [voterOf(r.deviceId), r])).values()];

// What the problem reports made at a moved tree's new spot say against the move. "No tag, looks right" says the
// tree is there, so it is not one.
const CONTRADICTS_MOVE = new Set(["NOT_HERE", "DIFFERENT_TREE", "NO_TAG_UNSURE", "MOVED"]);
const MOVE_UNDO_PEOPLE = 2;

// Latest report per (device, target): a device can change its mind but only ever counts once.
// `voterOf` maps a device id to who it counts as: devices linked to one account are one voice, so one
// person cannot be several independent reporters by signing the same account in on several devices.
// Anonymous devices stay separate voices (nothing says they belong to one person).
// `apart` marks reports that keep a slot of their own beside the person's other report on the target.
function latestPerDevice(reports, voterOf = (id) => id, apart = () => false) {
  const latest = new Map();
  for (const r of reports) {
    // A confirmation of a moved tree is its own voice on the target: it must not replace the same
    // person's MOVED claim (or verify) there, nor be replaced by it.
    const key = `${voterOf(r.deviceId)}|${targetOf(r)}${statusClass(r.kind, r.status) === "moved-confirm" ? "|mc" : ""}${apart(r) ? "|new" : ""}`;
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

// -> { overlay: { [target]: {s,st,n,t,...} }, conflicts: [target], scores: { [deviceId]: {...} } }
// `owners` (optional): deviceId -> account key for devices linked to an account (lib/community-account.js).
// `registerTargets` (optional Map "tree:<record>" -> {lat, lon}): the register's own tree positions. A tree
// MOVED claim only counts when it lies within MOVED_MAX_METRES of the register's position; with no
// register position it fails closed.
function computeCommunityState(reports, validations = [], owners = null, { adventureTargets = null, adventureReportIds = null, registerTargets = null, carriedMovedAgreed = null, previousOverlay = null } = {}) {
  const valid = reports.filter((r) => !validateReport(r));
  const movedUncounted = new Set(); // MOVED reports that pass the local checks but not the register reach
  // Whether a MOVED report that passes the local checks also reaches the register's position. While the
  // register is unavailable, only reports the previous snapshot already agreed on (carriedMovedAgreed)
  // keep counting, so an outage does not flap the public overlay; claims made in it do not count.
  const movedReaches = (r) => {
    if (!(registerTargets instanceof Map)) return carriedMovedAgreed instanceof Set && carriedMovedAgreed.has(r.id);
    const listed = registerTargets.get(r.target);
    return !!listed && Number.isFinite(listed.lat) && Number.isFinite(listed.lon)
      && distanceMetres(listed.lat, listed.lon, r.newLat, r.newLon) <= MOVED_MAX_METRES;
  };
  const counts = (r) => {
    if (!isNear(r)) return false;
    if (r.kind === "tree" && r.status === "MOVED") {
      const ok = movedReaches(r);
      if (!ok) movedUncounted.add(r.id);
      return ok;
    }
    return true;
  };
  // Superseded MOVED reports (an earlier one by the same voice) are flagged per report id too.
  for (const r of valid) if (r.kind === "tree" && r.status === "MOVED" && isNear(r) && !movedReaches(r)) movedUncounted.add(r.id);
  const movedAgreed = new Set(); // ids of the MOVED reports that formed an overlay entry
  const voterOf = (deviceId) => (owners && owners[deviceId]) || deviceId;
  const isMovedConfirm = (r) => statusClass(r.kind, r.status) === "moved-confirm";
  const haveRegister = registerTargets instanceof Map;
  const listedOf = (target) => {
    const at = haveRegister ? registerTargets.get(target) : null;
    return at && Number.isFinite(at.lat) && Number.isFinite(at.lon) ? at : null;
  };
  // A MOVED claim the register has since adopted: made against an older position, naming about where it is now.
  // Not one made of the tree where an earlier claim said it had moved to (the card draws it there once confirmed):
  // that is a walker saying the tree is back at the listed position, and it counts against the move. Only an older,
  // counted, signed-in claim names such a spot, so a later claim cannot bring back the ones the register adopted.
  const signedIn = (r) => Boolean(owners && owners[r.deviceId]);
  const claimedSpots = new Map(); // target -> the signed-in, counted claims naming a spot elsewhere
  for (const r of valid) {
    const listed = r.kind === "tree" && r.status === "MOVED" ? listedOf(r.target) : null;
    if (!listed || !signedIn(r) || !counts(r) || distanceMetres(listed.lat, listed.lon, r.newLat, r.newLon) <= NEAR_METRES * 2) continue;
    if (!claimedSpots.has(r.target)) claimedSpots.set(r.target, []);
    claimedSpots.get(r.target).push(r);
  }
  const isStale = (r) => {
    const listed = r.kind === "tree" && r.status === "MOVED" ? listedOf(r.target) : null;
    return !!listed && distanceMetres(listed.lat, listed.lon, r.targetLat, r.targetLon) > NEAR_METRES
      && distanceMetres(listed.lat, listed.lon, r.newLat, r.newLon) <= NEAR_METRES * 2
      && !(claimedSpots.get(r.target) || []).some((c) => (c.ts || 0) < (r.ts || 0)
        && distanceMetres(c.newLat, c.newLon, r.targetLat, r.targetLon) <= NEAR_METRES);
  };
  // Confirmed moves, by tree. Only signed-in walkers can move a tree (device ids are free to mint; accounts are not),
  // so anonymous claims only ever question it. Without the register, only the move already published stands.
  const movedHistory = new Map();
  for (const r of valid) {
    if (r.kind !== "tree" || r.status !== "MOVED" || !signedIn(r) || isStale(r) || !counts(r)) continue;
    if (!movedHistory.has(r.target)) movedHistory.set(r.target, []);
    movedHistory.get(r.target).push(r);
  }
  const moves = new Map(); // target -> {lat, lon, n, claims?}
  if (haveRegister) {
    for (const [target, history] of movedHistory) {
      const listed = listedOf(target);
      const move = listed ? confirmedMove(latestPerDevice(history, voterOf), history, voterOf) : null;
      // A "move" this small from the listed position is only a question.
      if (move && distanceMetres(listed.lat, listed.lon, move.lat, move.lon) > NEAR_METRES) moves.set(target, { ...move, n: move.claims.length });
    }
  } else {
    for (const [target, prev] of Object.entries(previousOverlay || {})) {
      if (prev && prev.moved && Number.isFinite(prev.lat) && Number.isFinite(prev.lon)) moves.set(target, { lat: prev.lat, lon: prev.lon, n: prev.n });
    }
  }
  // A check or report made of the tree where a confirmed move draws it.
  const atMovedSpot = (r) => {
    const move = r.kind === "tree" ? moves.get(r.target) : null;
    if (!move) return false;
    const listed = listedOf(r.target) || (previousOverlay?.[r.target] ? { lat: previousOverlay[r.target].tlat, lon: previousOverlay[r.target].tlon } : null);
    return distanceMetres(r.targetLat, r.targetLon, move.lat, move.lon) <= NEAR_METRES
      && !(listed && distanceMetres(r.targetLat, r.targetLon, listed.lat, listed.lon) <= NEAR_METRES);
  };
  // A verify at the new spot neither contradicts the move nor replaces the same person's claim.
  const atClaimedSpot = (r) => statusClass(r.kind, r.status) === "confirm" && atMovedSpot(r);
  const latest = latestPerDevice(valid.filter((r) => !isMovedConfirm(r)), voterOf, atClaimedSpot);
  const latestConfirms = latestPerDevice(valid.filter(isMovedConfirm), voterOf);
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
  for (const [target, list] of byTarget) {
    const live = list.filter((r) => !isStale(r));
    if (!live.length) continue;
    const near = live.filter(counts);
    const t = Math.max(...live.map((r) => r.ts || 0));
    if (target.startsWith("new:")) {
      const sample = near[0] || live[0];
      overlay[target] = {
        s: near.length >= 2 ? "new-confirmed" : "new",
        st: sample.status,
        n: near.length,
        ...(normalizeTag(sample.tagNumber) ? { tag: normalizeTag(sample.tagNumber) } : {}),
        lat: Number(sample.lat.toFixed(6)),
        lon: Number(sample.lon.toFixed(6)),
        t,
      };
      resolved.set(target, { s: overlay[target].s });
      continue;
    }
    const confirms = onePerVoice(near.filter((r) => statusClass(r.kind, r.status) === "confirm"), voterOf);
    let questions = near.filter((r) => statusClass(r.kind, r.status) === "question");
    // Problem reports made at a confirmed move's new spot speak against the move, not for it: two people undo it.
    let move = moves.get(target) || null;
    if (move) {
      const against = questions.filter((r) => CONTRADICTS_MOVE.has(r.status) && atMovedSpot(r)
        && !(r.status === "MOVED" && distanceMetres(r.newLat, r.newLon, move.lat, move.lon) <= NEAR_METRES));
      questions = questions.filter((r) => !against.includes(r));
      if (onePerVoice(against, voterOf).length >= MOVE_UNDO_PEOPLE) move = null;
    }
    // MOVED claims only agree when they cluster: take the largest group of claimed spots all within
    // MOVED_TO_REPORTED_METRES of each other. The rest of the MOVED claims stay pending.
    // Which of several equal-size groups wins must not depend on ledger read order: claims are taken
    // earliest first (timestamp, then id), so a tie goes to the group seeded by the earliest claim.
    const movedClaims = questions.filter((r) => r.status === "MOVED")
      .sort((a, b) => (a.ts || 0) - (b.ts || 0) || String(a.id).localeCompare(String(b.id)));
    let cluster = [];
    for (const seed of movedClaims) {
      const group = [seed];
      for (const o of movedClaims) {
        if (o !== seed && group.every((g) => distanceMetres(g.newLat, g.newLon, o.newLat, o.newLon) <= MOVED_TO_REPORTED_METRES)) group.push(o);
      }
      if (group.length > cluster.length) cluster = group;
    }
    // The confirmed move's own claims are the agreeing ones, however many anonymous claims name another spot.
    if (move) cluster = movedClaims.filter((r) => distanceMetres(move.lat, move.lon, r.newLat, r.newLon) <= NEAR_METRES);
    const agreeing = questions.filter((r) => r.status !== "MOVED" || cluster.includes(r));
    const [topStatus, topCount] = mostCommon(agreeing.map((r) => r.status));
    // The position shown for a tree is the register's, never the reporter's. Without the register, what was last
    // published stands. (A place has no register: its position is the one its reporters saw.)
    const isTree = target.startsWith("tree:");
    const previous = isTree && !haveRegister ? previousOverlay?.[target] : null;
    const seen = isTree ? null : live.find((r) => Number.isFinite(r.targetLat) && Number.isFinite(r.targetLon));
    const listed = isTree ? listedOf(target) || (previous && Number.isFinite(previous.tlat) ? { lat: previous.tlat, lon: previous.tlon } : null)
      : seen && { lat: seen.targetLat, lon: seen.targetLon };
    const position = listed ? { tlat: Number(listed.lat.toFixed(6)), tlon: Number(listed.lon.toFixed(6)) } : {};
    if (topStatus !== "MOVED") move = null;
    const contradicting = move ? confirms.filter((r) => !atMovedSpot(r)) : confirms;
    if (agreeing.length >= 2 && topCount >= 2 && agreeing.length > contradicting.length) {
      const entry = { s: "questioned", st: topStatus, n: topCount, t, ...position };
      if (topStatus === "MOVED") {
        for (const r of cluster) movedAgreed.add(r.id);
        // `moved` on a questioned entry, so an app that does not know it still shows the tree as questioned.
        const spot = !haveRegister ? previous && Number.isFinite(previous.lat) && { lat: previous.lat, lon: previous.lon }
          : move || { lat: cluster.reduce((a, r) => a + r.newLat, 0) / cluster.length, lon: cluster.reduce((a, r) => a + r.newLon, 0) / cluster.length };
        if (spot) Object.assign(entry, { lat: Number(spot.lat.toFixed(6)), lon: Number(spot.lon.toFixed(6)) });
        if (move) Object.assign(entry, { moved: true, n: move.n });
      }
      overlay[target] = entry;
      resolved.set(target, { s: "questioned", st: topStatus });
    } else if (confirms.length && questions.length) {
      conflicts.push(target);
      const counts = Object.create(null);
      for (const r of near) counts[r.status] = (counts[r.status] || 0) + 1;
      conflictDetails.push({ target, counts, t, ...position });
    } else if (confirms.length) {
      overlay[target] = { s: confirms.length >= 2 ? "confirmed" : "verified", n: confirms.length, t };
      resolved.set(target, { s: "verified" });
    }
  }

  // A register reward for a pin-off report answers the offsets reported up to it, not later ones.
  const answered = new Map(); // target -> time
  for (const item of validations) {
    if (item.kind !== "register" || item.status !== "VERIFIED_OFFSET") continue;
    answered.set(item.target, Math.max(answered.get(item.target) || 0, item.at ?? Infinity));
  }
  // Pin-off reports, averaged per verified tree (one per voice). Measured from the register's position when known;
  // a spot further than OFFSET_MAX_METRES from it is left out.
  for (const [target, list] of byTarget) {
    const entry = overlay[target];
    if (!entry || !target.startsWith("tree:") || (entry.s !== "verified" && entry.s !== "confirmed")) continue;
    const listed = listedOf(target);
    const reported = onePerVoice(list.filter((r) => r.status === "VERIFIED_OFFSET" && counts(r)), voterOf)
      .filter((r) => !answered.has(target) || (r.ts || 0) > answered.get(target));
    if (!haveRegister) {
      if (reported.length && previousOverlay?.[target]?.off) entry.off = previousOverlay[target].off;
      continue;
    }
    if (!listed) continue;
    const offsets = reported.filter((r) => distanceMetres(listed.lat, listed.lon, r.newLat, r.newLon) <= OFFSET_MAX_METRES)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0) || String(a.id).localeCompare(String(b.id)));
    if (!offsets.length) continue;
    const average = (field) => Number((offsets.reduce((sum, r) => sum + r[field], 0) / offsets.length).toFixed(6));
    entry.off = {
      n: offsets.length,
      lat: average("newLat"),
      lon: average("newLon"),
      tlat: Number(listed.lat.toFixed(6)),
      tlon: Number(listed.lon.toFixed(6)),
      t: Math.max(...offsets.map((r) => r.ts || 0)),
    };
  }

  // Confirmations of a moved tree. They count only against a MOVED entry that exists now: the walker is
  // within NEAR_METRES of the entry's reported spot with an accurate fix, and is not one of the voices
  // whose MOVED claim formed the entry (those already count). One per voice per target (latest report).
  const movedConfirmed = new Set(); // ids of the confirmations that counted
  const movedConfirmPaid = new Set(); // the first MOVED_CONFIRM_PAID_MAX per tree (earliest first) that earn points
  const movedVoices = new Map(); // target -> voices that authored an agreeing MOVED claim
  for (const r of latest) {
    if (r.kind === "tree" && r.status === "MOVED" && movedAgreed.has(r.id)) {
      if (!movedVoices.has(r.target)) movedVoices.set(r.target, new Set());
      movedVoices.get(r.target).add(voterOf(r.deviceId));
    }
  }
  const confirmsInOrder = [...latestConfirms].sort((a, b) => (a.ts || 0) - (b.ts || 0) || String(a.id).localeCompare(String(b.id)));
  const paidPerTarget = new Map();
  for (const r of confirmsInOrder) {
    const entry = overlay[r.target];
    if (!entry || entry.s !== "questioned" || entry.st !== "MOVED" || !isNear(r)) continue;
    if (!(distanceMetres(r.lat, r.lon, entry.lat, entry.lon) <= NEAR_METRES)) continue;
    if (movedVoices.get(r.target)?.has(voterOf(r.deviceId))) continue;
    movedConfirmed.add(r.id);
    entry.mv = (entry.mv || 0) + 1;
    if ((paidPerTarget.get(r.target) || 0) < MOVED_CONFIRM_PAID_MAX) {
      paidPerTarget.set(r.target, (paidPerTarget.get(r.target) || 0) + 1);
      movedConfirmPaid.add(r.id);
    }
  }

  // One row per moved tree for the admin's list. Whitelisted fields only (never a device, account, note,
  // photo or report id); `d` is the distance in metres between the listed and the reported spot.
  const adminMoved = [];
  for (const [target, entry] of Object.entries(overlay)) {
    if (entry.s !== "questioned" || entry.st !== "MOVED" || !target.startsWith("tree:") || !Number.isFinite(entry.lat)) continue;
    const tagged = (byTarget.get(target) || []).filter((r) => movedAgreed.has(r.id) && normalizeTag(r.tagNumber))
      .sort((a, b) => (a.ts || 0) - (b.ts || 0) || String(a.id).localeCompare(String(b.id)))[0];
    adminMoved.push({
      target,
      ...(tagged ? { tag: normalizeTag(tagged.tagNumber) } : {}),
      tlat: entry.tlat ?? null,
      tlon: entry.tlon ?? null,
      lat: entry.lat,
      lon: entry.lon,
      n: entry.n,
      mv: entry.mv || 0,
      t: entry.t,
      d: Number.isFinite(entry.tlat) && Number.isFinite(entry.tlon) ? Math.round(distanceMetres(entry.tlat, entry.tlon, entry.lat, entry.lon)) : null,
    });
  }
  adminMoved.sort((a, b) => b.t - a.t || a.target.localeCompare(b.target));

  // One pin per place target for the admin map's Reports layer (spec-admin.md). Whitelisted fields only: no
  // device, account, note, photo or report id ever goes in. The position is the place's own (the target
  // position the reporters saw), or for a missing place the reporter's fix; null when the snapshot has none.
  const adminPlaces = [];
  const conflictSet = new Set(conflicts);
  for (const [target, list] of byTarget) {
    if (!isPlaceTarget(target)) continue;
    const entry = overlay[target];
    let status = "reported";
    let outcome = "pending";
    if (conflictSet.has(target)) { status = "conflict"; outcome = "conflicting"; }
    else if (entry && entry.s === "questioned") { status = "questioned"; outcome = "accepted"; }
    else if (entry && (entry.s === "verified" || entry.s === "confirmed")) { status = "verified"; outcome = entry.s === "confirmed" ? "accepted" : "pending"; }
    else if (entry && entry.s === "new-confirmed") { status = "new-confirmed"; outcome = "accepted"; }
    else if (entry && entry.s === "new") { status = "new"; }
    const questions = list.filter((r) => statusClass(r.kind, r.status) !== "confirm");
    const [st] = mostCommon((questions.length ? questions : list).map((r) => r.status));
    // Deterministic whatever order the ledger came in: earliest report first (time, then id).
    const ordered = [...list].sort((a, b) => (a.ts || 0) - (b.ts || 0) || String(a.id).localeCompare(String(b.id)));
    let lat = null;
    let lon = null;
    if (target.startsWith("new:")) {
      lat = ordered[0].lat;
      lon = ordered[0].lon;
    } else {
      // The position most reporters saw for the place; a tie goes to the earliest report.
      const tally = new Map();
      for (const r of ordered) {
        if (!Number.isFinite(r.targetLat) || !Number.isFinite(r.targetLon)) continue;
        const k = `${r.targetLat.toFixed(6)},${r.targetLon.toFixed(6)}`;
        tally.set(k, (tally.get(k) || 0) + 1);
      }
      const best = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
      if (best) [lat, lon] = best[0].split(",").map(Number);
    }
    adminPlaces.push({
      key: target,
      lat: Number.isFinite(lat) ? Number(lat.toFixed(6)) : null,
      lon: Number.isFinite(lon) ? Number(lon.toFixed(6)) : null,
      status,
      st,
      outcome,
      n: list.filter(isNear).length, // near reporters only, the ones the outcome is decided by
      t: Math.max(...list.map((r) => r.ts || 0)),
    });
  }

  // Scores. Verify = 1 point at once; +1 when an independent device agrees. New find = 1,
  // +3 once a second device finds it. A question that the community upheld = 2.
  const scores = Object.create(null);
  const adventureAwarded = new Set();
  const adventureReports = new Set();
  // What the server paid, by report id, so the app shows the same coins it was paid (spec-community.md, "Your Finds").
  // firstCheckPaid: the report the first-check coin belongs to (the first verifier's newest report on that tree, which
  // is a later problem report if they changed their mind). confirmationPaid: reports paid the confirmation (a verify
  // another person also made) or the second-finder bonus (a new tree two people found).
  const firstCheckPaid = new Set();
  const confirmationPaid = new Set();
  // A tree report that is its own device's newest on the target but not its voice's: another device on the same account
  // reported on that tree later, and only that later report scores. The row for the older device says so.
  const latestIds = new Set(latest.map((r) => r.id));
  const supersededReports = new Set(latestPerDevice(valid.filter((r) => r.kind === "tree" && !isMovedConfirm(r)), undefined, atClaimedSpot).filter((r) => !latestIds.has(r.id)).map((r) => r.id));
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
  // Earliest counted near verify per tree over the full history (not only each voter's newest report).
  const firstVerifies = new Map();
  for (const r of valid) {
    if (r.kind !== "tree" || isMovedConfirm(r) || statusClass(r.kind, r.status) !== "confirm" || !counts(r)) continue;
    const key = targetOf(r);
    const prev = firstVerifies.get(key);
    if (!prev || (r.ts || 0) < (prev.ts || 0) || ((r.ts || 0) === (prev.ts || 0) && String(r.id).localeCompare(String(prev.id)) < 0)) firstVerifies.set(key, r);
  }
  const ensure = (id) => (scores[id] ||= { points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0 });
  // Every coin is also listed as a paid item (the device credited, a key naming what it was paid for, its points).
  // The rebuild keeps those in an add-only ledger (community-computed.js), so a coin earned stays earned even when
  // later reports or a new register would no longer pay it on a recount.
  const paidItems = [];
  const pay = (deviceId, key, points) => { ensure(deviceId).points += points; paidItems.push({ deviceId, key, points }); };
  const verifiedBy = new Set(); // "voice|target": a voice with a verify at both spots of a moved tree counts once
  for (const [target, list] of byTarget) {
    const near = list.filter(counts);
    // The first counted verify of a tree earns POINTS.firstCheck on top, once per tree, to whoever made the earliest
    // counted near verify in the whole history (time, then id), not to whoever's newest report is earliest. A repeat
    // verify, or a later change of mind to a problem report, never moves it; a later person never earns it. An
    // adventure report that is the first verifier earns it on top of the adventure reward.
    const firstVerify = firstVerifies.get(target);
    if (firstVerify && !list.some((r) => r.id === firstVerify.id)) {
      // Their newest report differs (a repeat or a flip), so the loop below would not meet the first one: pay here.
      pay(firstVerify.deviceId, `firstCheck|${target}`, POINTS.firstCheck);
      // The coin shows on that device's newest report for the tree, the row it has there.
      const theirs = valid.filter((o) => o.deviceId === firstVerify.deviceId && !isMovedConfirm(o) && targetOf(o) === target);
      theirs.sort((a, b) => (b.ts || 0) - (a.ts || 0) || String(b.id).localeCompare(String(a.id)));
      firstCheckPaid.add(theirs[0].id);
    }
    for (const r of list) {
      const score = ensure(r.deviceId);
      score.reports += 1;
      if (!counts(r)) continue; // no points for a report made from far away
      // A place report is recorded for the admin map and the reporter's log only. It earns no consensus
      // points: the reward for a place report is the one paid when its issue is closed as completed.
      if (r.kind === "place") continue;
      const cls = statusClass(r.kind, r.status);
      if (cls === "confirm") {
        const once = `${voterOf(r.deviceId)}|${target}`;
        if (verifiedBy.has(once) && !(firstVerify && firstVerify.id === r.id)) continue;
        verifiedBy.add(once);
        score.verified += 1;
        pay(r.deviceId, `verify|${target}`, adventureReports.has(r.id) ? POINTS.adventure : POINTS.verify);
        if (firstVerify && firstVerify.id === r.id) { pay(r.deviceId, `firstCheck|${target}`, POINTS.firstCheck); firstCheckPaid.add(r.id); }
        if (near.some((o) => voterOf(o.deviceId) !== voterOf(r.deviceId) && statusClass(o.kind, o.status) === "confirm")) {
          score.confirmed += 1;
          pay(r.deviceId, `confirmed|${target}`, POINTS.verifyConfirmed);
          confirmationPaid.add(r.id);
        }
      } else if (cls === "new") {
        pay(r.deviceId, `newTree|${target}`, POINTS.newTree);
        if (near.some((o) => voterOf(o.deviceId) !== voterOf(r.deviceId))) {
          score.confirmed += 1;
          pay(r.deviceId, `newSecond|${target}`, POINTS.newTreeSecondFinder);
          confirmationPaid.add(r.id);
        }
      } else if (cls === "question") {
        const res = resolved.get(target);
        if (res && res.s === "questioned" && res.st === r.status && (r.status !== "MOVED" || movedAgreed.has(r.id))) {
          score.confirmed += 1;
          pay(r.deviceId, `correction|${target}`, POINTS.correction);
        }
      }
    }
  }
  // Rewards that arrived later. A register update that agrees with a report also resolves it: the
  // register now says what walkers found, so the "questioned" note and the pending new tree go.
  for (const r of latestConfirms) {
    const score = ensure(r.deviceId);
    score.reports += 1;
    if (movedConfirmed.has(r.id)) score.confirmed += 1;
    if (movedConfirmPaid.has(r.id)) pay(r.deviceId, `movedConfirm|${r.target}`, POINTS.movedConfirm);
  }
  const rewards = { register: 0, fix: 0, placeConfirmed: 0 };
  const rewarded = new Set(); // one reward per person per reason: linked devices of one account share it
  for (const item of validations) {
    const points = REWARD_POINTS[item.kind];
    if (!points || !item.deviceId) continue;
    const target = item.kind === "register" ? registerTargetOf(item) : null;
    if (item.kind === "register") {
      const entry = overlay[target];
      if (entry && (entry.s === "new" || entry.s === "new-confirmed" || entry.st === item.status)) delete overlay[target];
    }
    const key = item.kind === "register" ? `register|${target}|${item.status}` : `${item.kind}|${item.issue}`;
    const who = `${voterOf(item.deviceId)}|${key}`;
    if (rewarded.has(who)) continue;
    rewarded.add(who);
    const score = ensure(item.deviceId);
    pay(item.deviceId, key, points);
    rewards[item.kind] += 1;
    if (item.kind === "register") score.validated += 1; else score.fixed += 1;
  }
  // What a different person's near verify of each tree pays right now: the verify coin plus either the confirmation coin
  // (a near verify by someone else exists) or the first-check coin (nobody has ever made a counted near verify).
  // Where the first verifier later changed their mind and nobody else verified, it pays the verify coin only. Only the
  // trees where the answer differs from what the public overlay entry alone suggests are listed (no entry: "first";
  // verified or confirmed: "second"; any other entry: nothing extra), so the check card promises what is paid.
  const payouts = Object.create(null);
  for (const [target, list] of byTarget) {
    if (target.startsWith("new:") || isPlaceTarget(target)) continue;
    const kind = list.some((o) => counts(o) && statusClass(o.kind, o.status) === "confirm") ? "second" : firstVerifies.has(target) ? "" : "first";
    const entry = overlay[target];
    const shown = !entry ? "first" : entry.s === "verified" || entry.s === "confirmed" ? "second" : "";
    if (kind !== shown) payouts[target] = kind;
  }
  return { payouts, overlay, conflicts, conflictDetails, scores, rewards, adventureReports: [...adventureReports], movedUncounted: [...movedUncounted], movedAgreed: [...movedAgreed], movedConfirmed: [...movedConfirmed], movedConfirmPaid: [...movedConfirmPaid], firstCheckPaid: [...firstCheckPaid], supersededReports: [...supersededReports], confirmationPaid: [...confirmationPaid], adminPlaces, adminMoved, paidItems };
}

// What a contributor sees against one of their own reports, from the hourly snapshot.
// The key a report is filed under in the overlay, the conflict list and the register validations. A new
// tree has no `target` of its own (it is stored with target undefined), so it is keyed by its tag.
// The key a register reward is filed under. A new tree is one thing whatever `target` the report carried, so a
// reward for it is keyed by its tag alone (older stored rewards without a tag keep the target they were saved with).
function registerTargetOf(item) {
  const tag = item.status === "NEW_TREE" ? normalizeTag(item.tag) : "";
  return tag ? `new:tree:tag:${tag}` : item.target && canonicalTreeKey(item.target);
}

function canonicalTarget(report) {
  if (statusClass(report.kind, report.status) === "new" && Number.isFinite(report.lat) && Number.isFinite(report.lon)) return newKey(report);
  return report.target;
}

// `movedUncounted` (optional Set of report ids from the snapshot): MOVED reports the server could not
// count against the register, which read as "far" like any other uncounted tree report.
// `movedAgreed` (optional Set of report ids from the snapshot): the MOVED reports that formed an overlay
// entry. A MOVED report is upheld only if it is in that set (without the field, an older snapshot,
// the distance to the entry is used instead).
function reportOutcome(report, entry, conflicts, validatedKeys, movedUncounted = null, movedAgreed = null, movedConfirmed = null, movedConfirmPaid = null) {
  if (report.kind === "tree" && !isNear(report)) return "far";
  if (report.kind === "tree" && report.status === "MOVED_CONFIRMED") {
    // Counted by the rebuild, or not: with a moved entry to confirm and no count, the walker was too far
    // from its reported spot (or is one of its authors); with no entry it waits.
    // "confirmed" = counted and paid; "counted" = counted (it raises mv) but past the paid cap, so 0 points.
    // An older snapshot without the paid list reads every counted one as confirmed.
    if (movedConfirmed && movedConfirmed.has(report.id)) return !movedConfirmPaid || movedConfirmPaid.has(report.id) ? "confirmed" : "counted";
    return movedConfirmed && entry && entry.s === "questioned" && entry.st === "MOVED" ? "far" : "pending";
  }
  if (report.kind === "tree" && report.status === "MOVED" && movedUncounted && movedUncounted.has(report.id)) return "far";
  const target = canonicalTarget(report);
  if (validatedKeys && validatedKeys.has(`${report.deviceId}|${target}|${report.status}`)) return "validated";
  if (conflicts.includes(target)) return "review";
  const cls = statusClass(report.kind, report.status);
  if (!entry) return "pending";
  if (cls === "new") return entry.s === "new-confirmed" ? "confirmed" : "pending";
  if (cls === "confirm") return entry.s === "confirmed" ? "confirmed" : "pending";
  if (cls === "question") {
    if (!(entry.s === "questioned" && entry.st === report.status)) return "pending";
    // A MOVED report is upheld only if it was one of the agreeing cluster.
    if (report.kind === "tree" && report.status === "MOVED" && movedAgreed) return movedAgreed.has(report.id) ? "confirmed" : "pending";
    if (report.kind === "tree" && report.status === "MOVED"
      && !(Number.isFinite(entry.lat) && Number.isFinite(entry.lon) && distanceMetres(entry.lat, entry.lon, report.newLat, report.newLon) <= MOVED_TO_REPORTED_METRES)) return "pending";
    return "confirmed";
  }
  return "pending";
}

// Admin usage numbers (spec-admin.md): how many people are using the feature and what they say.
function communityAdminStats(reports, state, now = Date.now()) {
  const valid = reports.filter((r) => !validateReport(r));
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
  // Tree figures only: place reports are in the overlay too but are not trees.
  const entries = Object.entries(state.overlay).filter(([key]) => !isPlaceTarget(key)).map(([, entry]) => entry);
  const points = Object.values(state.scores).map((s) => s.points);
  // Which targets are in conflict, trees and places alike: only the target, the status counts and the latest
  // date are copied, never a device, account, note, photo or position.
  const conflictList = (state.conflictDetails || []).map(({ target, counts, t }) => {
    const tree = !isPlaceTarget(target);
    return {
      kind: tree ? "tree" : "place",
      ref: String(target).replace(tree ? /^tree:/ : /^place:(id:)?/, ""),
      counts: { ...counts },
      t,
    };
  }).sort((a, b) => b.t - a.t || a.ref.localeCompare(b.ref));
  return {
    reports: valid.length,
    conflictList,
    devices: devices.size,
    activeDevices7d: activeSince(7),
    activeDevices1d: activeSince(1),
    byStatus,
    perDay,
    questioned: entries.filter((e) => e.s === "questioned").length,
    verified: entries.filter((e) => e.s === "verified" || e.s === "confirmed").length,
    newTreesUnconfirmed: entries.filter((e) => e.s === "new").length,
    newTreesConfirmed: entries.filter((e) => e.s === "new-confirmed").length,
    conflicts: state.conflicts.filter((key) => !isPlaceTarget(key)).length,
    totalPoints: points.reduce((a, b) => a + b, 0),
  };
}

module.exports = { canonicalTreeKey, registerTargetOf, isPlaceTarget, canonicalTarget, isNear, isAdventureEligibleReport, REWARD_POINTS, normalizeTag, reportOutcome, communityAdminStats, STATUSES, NEAR_METRES, statusClass, validateReport, computeCommunityState, distanceMetres };
