// The one map-gesture policy: what a pinch, a wheel or trackpad pinch, a drag and the Recentre button do on every
// screen, held as one table (MAP_GESTURE_RULES) so a change in one row updates every screen that shares it.
// Pure: no DOM, no state. js/nav.js builds the facts and asks (mapGesturePolicyNow); it holds the gesture mechanics.
//
//   takes  true: every gesture is a free pan as soon as it moves, while the anchored camera allows it (no drag first).
// Every screen zooms the map with a pinch or wheel. Two fingers twisted past MAP_TWIST_SLOP_DEG also rotate it, which
// turns compass heading off until the pointer button. Nothing moves a panned map back by itself.
// Where a screen's Recentre goes back to is the screen's own framing (mapHomePill, js/app.js), not held here.
// The zoom buttons and focused-map keyboard actions use these same camera rules.
const MAP_GESTURE_RULES = {
  town: { takes: false },
  walk: { takes: false },
  community: { takes: true },
  place: { takes: true },
  survey: { takes: false },
  ahead: { takes: true },
  nearby: { takes: true },
};

// How far two fingers must twist before the map turns with them, so a plain pinch never rotates it.
const MAP_TWIST_SLOP_DEG = 12;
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

if (typeof module !== "undefined" && module.exports) module.exports = { MAP_GESTURE_RULES, MAP_TWIST_SLOP_DEG, mapGestureScreen, mapGesturePolicy };
