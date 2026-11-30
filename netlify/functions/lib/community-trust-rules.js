// The one place the community trust rules live, keyed by area (spec/spec-community.md, "Beta trust").
// Change a number here and the consensus pass follows. Bump `version` when a rule changes meaning.
//
//  - confirmationsNeeded: how many checks by other people, made at least confirmWaitMs after the first
//    check, a tree needs before it shows "Verified by 2 people" (and before the confirmation point).
//  - confirmWaitMs: the wait, measured on server receive times (`ts`, set in community-report.js).
//  - enforceDistance: false in the beta. Every check's real distance and GPS accuracy are recorded, and
//    none is refused on distance beyond the existing NEAR_METRES rule (community-points.js).
// "Invited tester" needs no rule here: only invited testers pass the community feature gate.
const HOUR_MS = 60 * 60 * 1000;

const TRUST_RULES = Object.freeze({
  version: 1,
  areas: Object.freeze({
    "epping-forest": Object.freeze({ confirmationsNeeded: 1, confirmWaitMs: 24 * HOUR_MS, enforceDistance: false }),
  }),
});

const DEFAULT_AREA = "epping-forest";

// Own properties only, so "__proto__" or "constructor" never resolve to something inherited.
function rulesFor(areaId) {
  const areas = TRUST_RULES.areas;
  return typeof areaId === "string" && Object.prototype.hasOwnProperty.call(areas, areaId) ? areas[areaId] : areas[DEFAULT_AREA];
}

module.exports = { TRUST_RULES, DEFAULT_AREA, rulesFor };
