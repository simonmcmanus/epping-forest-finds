// Filter-state rules shared by the app's initial state and Map setup.
// Rendering and event handlers remain in js/app.js; this boundary owns validation,
// persistence, and the derived filter sets used by both those consumers.

// The first-run map should feel interesting without becoming visually dense. Keep this
// list shared by the boot defaults and the onboarding dialog so a skipped setup and a
// completed setup produce the same initial map.
const DEFAULT_OVERVIEW_FILTER_KEYS = ["trees", "cows", "events", "pubs", "churches", "campsites", "plaques", "parking"];

function sanitizeOverviewFilters(filters) {
  return Array.from(new Set((Array.isArray(filters) ? filters : []).filter((key) => ALL_OVERVIEW_FILTER_KEYS.has(key))));
}

// The keys "Everything" stands for: every point category. The Walks chip is a list, never part of Everything, so a saved
// full list from before Walks existed still reads as Everything.
function everythingFilterKeys() {
  return FILTER_SUBFILTERS.map((subfilter) => subfilter.key).filter((key) => !WALK_FILTER_KEYS.has(key));
}

// Chips added after readers had already saved a set: a saved set holding every category that existed at its version was
// "Everything". Sets carry FILTER_SET_VERSION (none means version 1); list here the chips added after each older version,
// so switching off a chip the reader could see is kept.
const FILTER_SET_VERSION = 3;
const KEYS_ADDED_AFTER_VERSION = {
  1: ["courts", "gyms", "leisure", "dog_walks"],
  2: ["dog_walks"],
};

function sanitizeExpandedGroups(groups) {
  return Array.from(new Set((Array.isArray(groups) ? groups : []).filter((key) => FILTER_GROUPS_BY_KEY.has(key))));
}

function activeOverviewFilterSet() {
  return new Set(sanitizeOverviewFilters(state.overviewFilters));
}

function getActiveSubfiltersForGroup(groupKey, currentSet = activeOverviewFilterSet()) {
  const group = FILTER_GROUPS_BY_KEY.get(groupKey);
  if (!group) return [];
  return group.subfilters.map((subfilter) => subfilter.key).filter((key) => currentSet.has(key));
}

function isGroupActive(groupKey, currentSet = activeOverviewFilterSet()) {
  return getActiveSubfiltersForGroup(groupKey, currentSet).length > 0;
}

function isSubfilterActive(filterKey, currentSet = activeOverviewFilterSet()) {
  return currentSet.has(filterKey);
}

function getActiveGroupKeys(currentSet = activeOverviewFilterSet()) {
  return FILTER_GROUPS.filter((group) => isGroupActive(group.key, currentSet)).map((group) => group.key);
}

function getActivePlaceFilterKeys(currentSet = activeOverviewFilterSet()) {
  return Array.from(currentSet).filter((key) => PLACE_FILTER_KEYS.has(key));
}

function getActivePointFilterKeys(currentSet = activeOverviewFilterSet()) {
  return Array.from(currentSet).filter((key) => !LAYER_FILTER_KEYS.has(key) && !WALK_FILTER_KEYS.has(key));
}

function pointFilterKeysForNearestFallback() {
  const activePointFilters = getActivePointFilterKeys();
  if (state.overviewFilters.length > 0) return activePointFilters;
  return FILTER_SUBFILTERS
    .map((subfilter) => subfilter.key)
    .filter((key) => !LAYER_FILTER_KEYS.has(key) && !WALK_FILTER_KEYS.has(key));
}

function saveFilterState() {
  try {
    localStorage.setItem(FILTER_STATE_KEY, JSON.stringify({
      filters: state.overviewFilters,
      expandedGroups: state.overviewExpandedGroups,
      version: FILTER_SET_VERSION,
    }));
  } catch {}
}

// The reader's own real filters -- read once for the initial state object below, and again by
// goToInitialView to put them back after a /nearby/<slug> page's own ephemeral single category.
function loadStoredOverviewFilters() {
  try {
    const d = JSON.parse(localStorage.getItem(FILTER_STATE_KEY) || "null");
    if (d && Array.isArray(d.filters)) {
      const filters = sanitizeOverviewFilters(d.filters);
      // The Walks chip on its own is the /walks page's view (and a town's Walks tab), not a Nearby preference: Nearby itself
      // never opens as a walks list, so a saved walks-only set reads as the default filters.
      if (filters.length === 1 && filters[0] === WALKS_FILTER_KEY) return DEFAULT_OVERVIEW_FILTER_KEYS.slice();
      // An empty set is never a saved choice: un-pressing the last pill selects Everything, so an
      // empty stored set reads as every category.
      const addedSince = KEYS_ADDED_AFTER_VERSION[d.version || 1];
      const wasEverything = Boolean(addedSince) && everythingFilterKeys().every((key) => addedSince.includes(key) || filters.includes(key));
      return filters.length > 0 && !wasEverything ? filters : everythingFilterKeys();
    }
  } catch {}
  return DEFAULT_OVERVIEW_FILTER_KEYS.slice();
}
