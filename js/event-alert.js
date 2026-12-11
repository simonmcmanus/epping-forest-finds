// Epping Forest Finds — Nearby-event alert: the proximity check and the cue on the event's Nearby row when a community event is close.
//
// A classic script loaded before js/app.js (see app.html). It holds function declarations only,
// so it runs no code at load time; every value these functions read is declared in app.js or an
// earlier script, and they are first called once boot() has begun.

function eventAlertEnabled() {
  // Matches the "no filters selected shows everything" rule the rest of the Nearby screen
  // follows -- an event alert should not fire for a category the user explicitly turned off.
  return state.overviewFilters.length === 0 || isSubfilterActive("events");
}

// A live event inside the walking radius is pointed at in the Nearby list itself (a light accent and one line on
// its row, see nearbyCueRequest in js/inspector.js), never as an overlay. Off the Nearby screen it stays silent
// and the event is not marked alerted, so it is still pointed at when the reader next opens the list.
function checkEventProximityAlert(latitude, longitude, nowMs = Date.now()) {
  if (!eventAlertEnabled()) return;
  if (!Array.isArray(state.landmarks) || !state.landmarks.length) return;
  const radiusMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
  let nearest = null;
  let nearestMetres = Infinity;
  for (const place of state.landmarks) {
    if (!isEventCategory(place) || !isEventLive(place, nowMs)) continue;
    if (state.eventNearbyAlertedIds.has(place.id)) continue;
    const metres = distanceMetres(latitude, longitude, place.latitude, place.longitude);
    if (metres <= radiusMetres && metres < nearestMetres) {
      nearest = place;
      nearestMetres = metres;
    }
  }
  if (nearest) showEventNearbyCue(nearest, nearestMetres);
}

function showEventNearbyCue(event, metres) {
  if (typeof nearbyCueRequest !== "function") return false;
  const minutes = Math.max(1, Math.round(metres / walkingDistanceToMetres(1)));
  return nearbyCueRequest({
    kind: "event", type: "landmark", key: placeHashKey(event), topOnly: false,
    text: `On now, ${minutes} min walk`,
    // Marked alerted only once the row was really drawn with the cue, then never again this session: lingering in
    // range, or the next fix landing, must not point at the same event twice.
    onShown: () => state.eventNearbyAlertedIds.add(event.id),
  });
}
