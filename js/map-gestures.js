// The one map-gesture policy: what a pinch, a wheel or trackpad pinch, a drag and the Recentre button do on every
// screen, held as one table (MAP_GESTURE_RULES) so a change in one row updates every screen that shares it.
// Pure: no DOM, no state. js/nav.js builds the facts (mapGestureFacts) and asks; it holds the gesture mechanics.
//
//   zoom   "radius": a pinch or wheel resizes the walking radius (with or without a fix); "camera": it zooms the map.
//   takes  true: every gesture is a free pan from the first touch while the anchored camera allows it (no drag first).
// Where a screen's Recentre goes back to is the screen's own framing (mapHomePill, js/app.js), not held here.
// There are no zoom buttons on any screen.
const MAP_GESTURE_RULES = {
  town: { zoom: "camera", takes: false },
  walk: { zoom: "camera", takes: false },
  community: { zoom: "camera", takes: true },
  place: { zoom: "camera", takes: true },
  survey: { zoom: "camera", takes: false },
  ahead: { zoom: "camera", takes: true },
  nearby: { zoom: "radius", takes: false },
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

if (typeof module !== "undefined" && module.exports) module.exports = { MAP_GESTURE_RULES, mapGestureScreen, mapGesturePolicy };
