// Towns: the pure rules shared by the app and the build (spec/spec-data-rendering.md "Town category pages",
// spec/spec-data-fetching.md "Towns"). A classic script like the other js/ files, loaded before js/app.js; the
// build requires the same file (scripts/lib/towns.js, scripts/lib/town-categories.js), so the point-in-border
// algorithm, the category definitions and the wording exist once and the static pages and the live app cannot
// disagree about which town a place is in or what a category is called.
//
// File order in data/towns.json is precedence: a point inside more than one border belongs to the FIRST town.
// No DOM, no network, no app state.

// The categories a town offers, in the order of the count buttons on a town page. `label` is the button's name,
// `noun`/`singular` the words used in sentences. A category is one filter chip ("subfilter") or a whole filter
// group; either way each place is counted once, under the chip placeLabelFilterKey gives it.
const TOWN_CATEGORY_DEFS = [
  { kind: "subfilter", key: "pubs", label: "Pubs", noun: "pubs", singular: "pub" },
  { kind: "subfilter", key: "cafes", label: "Cafés", noun: "cafés", singular: "café" },
  { kind: "subfilter", key: "restaurants", label: "Restaurants", noun: "restaurants", singular: "restaurant" },
  { kind: "subfilter", key: "shops", label: "Shops", noun: "shops", singular: "shop" },
  { kind: "group", key: "history", label: "History and plaques", noun: "historic places and plaques", singular: "historic place or plaque" },
];

const TOWN_CATEGORY_PATH_PATTERN = /^\/towns\/([a-z0-9-]+)\/([a-z0-9-]+)\/?$/;

/** The URL slug of a category: its key with underscores as hyphens (the /nearby/<slug>/ scheme). */
function townCategorySlug(def) {
  return def.key.replace(/_/g, "-");
}

/** The definition behind a category slug, or null. */
function townCategoryDefForSlug(slug) {
  return TOWN_CATEGORY_DEFS.find((def) => townCategorySlug(def) === slug) || null;
}

/** The filter chips a category counts: [key] for a chip, every chip of the group for a group. */
function townCategoryFilterKeys(def, filterGroups) {
  if (def.kind !== "group") return [def.key];
  const group = filterGroups.find((candidate) => candidate.key === def.key);
  return group ? group.subfilters.map((subfilter) => subfilter.key) : [];
}

/** { townSlug, categorySlug, def } for /towns/<town>/<category>/ (a known category only), else null. */
function townCategoryRoute(pathname) {
  const match = TOWN_CATEGORY_PATH_PATTERN.exec(String(pathname || ""));
  if (!match) return null;
  const def = townCategoryDefForSlug(match[2]);
  return def ? { townSlug: match[1], categorySlug: match[2], def } : null;
}

/** "/towns/<town>/" and "/towns/<town>/<category>/": the town page and a category page of it. */
function townPagePathFor(townSlug) {
  return `/towns/${townSlug}/`;
}
function townCategoryPathFor(townSlug, def) {
  return `/towns/${townSlug}/${townCategorySlug(def)}/`;
}

/** "10 pubs in the parish" ("in the area" for a place that is not a parish), "1 pub in the parish". */
function townCategoryCountLine(def, count, town) {
  return `${count} ${count === 1 ? def.singular : def.noun} in ${town && town.parish === false ? "the area" : "the parish"}`;
}

/** "Pubs in Loughton". */
function townCategoryHeading(def, town) {
  return `${def.label} in ${town.name}`;
}

/** Ray casting. `ring` is a closed ring of [lon, lat]; a point exactly on an edge may fall either side. */
function pointInRing(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether a point lies inside a town's border (bounds are a cheap first test). */
function pointInTown(town, lon, lat) {
  if (typeof lon !== "number" || typeof lat !== "number" || !Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  const [west, south, east, north] = town.bounds;
  if (lon < west || lon > east || lat < south || lat > north) return false;
  return pointInRing(town.border, lon, lat);
}

/** The town a point belongs to: the first in file order whose border contains it, else null. */
function townForPoint(towns, lon, lat) {
  return towns.find((town) => pointInTown(town, lon, lat)) || null;
}

/**
 * The places a town category lists: those whose own town (townForPoint, so overlapping borders resolve the same
 * way as on the town page) is `townSlug` and whose chip (`labelKeyFor`, the app's placeLabelFilterKey) is one of
 * `filterKeys`. The one rule behind the static list, the town page's count and the live app's list.
 */
function townCategoryPlaces(places, towns, townSlug, filterKeys, labelKeyFor) {
  return places.filter((place) => {
    const key = labelKeyFor(place);
    if (!key || !filterKeys.includes(key)) return false;
    const town = townForPoint(towns, Number(place.longitude), Number(place.latitude));
    return Boolean(town) && town.slug === townSlug;
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    TOWN_CATEGORY_DEFS,
    townCategorySlug,
    townCategoryDefForSlug,
    townCategoryFilterKeys,
    townCategoryRoute,
    townPagePathFor,
    townCategoryPathFor,
    townCategoryCountLine,
    townCategoryHeading,
    pointInRing,
    pointInTown,
    townForPoint,
    townCategoryPlaces,
  };
}
