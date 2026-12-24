// The one map-gesture policy: what a pinch, a wheel or trackpad pinch, a drag and the Recentre button do on every
// screen, held as one table (MAP_GESTURE_RULES) so a change in one row updates every screen that shares it.
// Pure: no DOM, no state. js/nav.js builds the facts and asks (mapGesturePolicyNow); it holds the gesture mechanics.
//
//   zoom   "radius": a pinch or wheel resizes the walking radius (with or without a fix); "camera": it zooms the map.
//   takes  true: every gesture is a free pan from the first touch while the anchored camera allows it (no drag first).
//   resumes true: Recentre returns to the walker, so a pan that interrupted heading-up following may end by itself once
//          they have walked on (walkedOnSinceNudge below).
// Where a screen's Recentre goes back to is the screen's own framing (mapHomePill, js/app.js), not held here.
// There are no zoom buttons on any screen.
const MAP_GESTURE_RULES = {
  town: { zoom: "camera", takes: false, resumes: false },
  walk: { zoom: "camera", takes: false, resumes: false },
  community: { zoom: "camera", takes: true, resumes: true },
  place: { zoom: "camera", takes: true, resumes: false },
  survey: { zoom: "camera", takes: false, resumes: false },
  ahead: { zoom: "camera", takes: true, resumes: true },
  nearby: { zoom: "radius", takes: false, resumes: true },
};

// Which row of the table the screen on show is. Order matters: the first that holds wins.
// facts: { townMap, community, walk, selected, survey, ahead }, each a boolean. ahead: Nearby with a live compass (js/nearby-ahead.js).
function mapGestureScreen(facts) {
  if (facts.townMap) return "town";
  if (facts.community) return "community";
  if (facts.walk) return "walk";
  if (facts.selected) return "place";
  if (facts.survey) return "survey";
  if (facts.ahead) return "ahead";
  return "nearby";
}

function mapGesturePolicy(facts) {
  const screen = mapGestureScreen(facts);
  return { screen, ...MAP_GESTURE_RULES[screen] };
}

// When a map nudged out of heading-up following goes back to the walker by itself.
// Quiet: long enough to read what the nudge uncovered. Walked: past a pause's shuffling, and counted beyond the fix's own
// accuracy so GPS wander never adds up to it. Fixes: two running, so one stray fix is not a walk.
const WALK_ON_QUIET_MS = 10000;
const WALK_ON_METRES = 15;
const WALK_ON_FIXES = 2;

// Whether a fix `metres` from where the map was last touched, `accuracy` metres good, is the walker having moved on.
function walkedOnSinceNudge(metres, accuracy) {
  return metres > WALK_ON_METRES + Math.max(0, Number(accuracy) || 0);
}

if (typeof module !== "undefined" && module.exports) module.exports = { MAP_GESTURE_RULES, mapGestureScreen, mapGesturePolicy, walkedOnSinceNudge };
