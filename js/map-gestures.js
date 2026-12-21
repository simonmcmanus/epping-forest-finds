// The one map-gesture policy: what a pinch, a wheel or trackpad pinch, a drag and the Recentre button do on every
// screen, held as one table (MAP_GESTURE_RULES) so a change in one row updates every screen that shares it.
// Pure: no DOM, no state. js/nav.js builds the facts (mapGestureFacts) and asks; it holds the gesture mechanics.
//
//   zoom   "radius": a pinch or wheel resizes the walking radius (with or without a fix); "camera": it zooms the map.
//   pan    "free": a drag is a free pan (no snap-back) while the camera is anchored on the reader; "plain": a drag just moves the map.
//   takes  true: every gesture is a free pan from the first touch while the anchored camera allows it (no drag first).
//   home   what the Recentre control goes back to (null: nothing to go back to).
// There are no zoom buttons on any screen.
const MAP_GESTURE_RULES = {
  town: { zoom: "camera", pan: "plain", takes: false, home: "town" },
  walk: { zoom: "camera", pan: "plain", takes: false, home: "walk" },
  community: { zoom: "camera", pan: "free", takes: true, home: "forest" },
  place: { zoom: "camera", pan: "free", takes: true, home: "place" },
  survey: { zoom: "camera", pan: "plain", takes: false, home: null },
  nearby: { zoom: "radius", pan: "free", takes: false, home: "ring" },
};

// Which row of the table the screen on show is. Order matters: the first that holds wins.
// facts: { townMap, community, walk, selected, survey }, each a boolean.
function mapGestureScreen(facts) {
  if (facts.townMap) return "town";
  if (facts.community) return "community";
  if (facts.walk) return "walk";
  if (facts.selected) return "place";
  if (facts.survey) return "survey";
  return "nearby";
}

function mapGesturePolicy(facts) {
  const screen = mapGestureScreen(facts);
  return { screen, ...MAP_GESTURE_RULES[screen] };
}

if (typeof module !== "undefined" && module.exports) module.exports = { MAP_GESTURE_RULES, mapGestureScreen, mapGesturePolicy };
