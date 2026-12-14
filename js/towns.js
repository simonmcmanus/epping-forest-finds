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

/**
 * "10 pubs in the parish", "1 pub in the parish". "In the area" for a place that is not a parish, and for any town whose
 * border is only approximate (it is not the parish's real border, so the count does not claim to be the parish's).
 */
function townCategoryCountLine(def, count, town) {
  const area = town && (town.parish === false || town.borderQuality === "approximate");
  return `${count} ${count === 1 ? def.singular : def.noun} in ${area ? "the area" : "the parish"}`;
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
 * Every place the town categories could list, grouped by the town it is in: Map<town slug, [{ place, key }]> in the
 * order of `places`. `keys` are the chips of interest (a place under any other chip is left out); `key` is the chip
 * `labelKeyFor` (the app's placeLabelFilterKey) gives the place. A place's town is townForPoint, so overlapping
 * borders resolve the same way as on the town page, and each place is border-tested once, however many categories
 * then ask for it (townIndexPlaces).
 */
function townPlaceIndex(places, towns, labelKeyFor, keys) {
  const byTown = new Map();
  for (const place of places) {
    // The cheap border test first: a place in no town is never classified (the classifier is the costly part).
    const town = townForPoint(towns, Number(place.longitude), Number(place.latitude));
    if (!town) continue;
    const key = labelKeyFor(place);
    if (!key || !keys.includes(key)) continue;
    if (!byTown.has(town.slug)) byTown.set(town.slug, []);
    byTown.get(town.slug).push({ place, key });
  }
  return byTown;
}

/** The places of one town under any of `filterKeys` out of a townPlaceIndex, in data order. */
function townIndexPlaces(index, townSlug, filterKeys) {
  return (index.get(townSlug) || []).filter((entry) => filterKeys.includes(entry.key)).map((entry) => entry.place);
}

/**
 * The places a town category lists: those whose own town is `townSlug` and whose chip is one of `filterKeys`. The
 * one rule behind the static list, the town page's count and the live app's list.
 */
function townCategoryPlaces(places, towns, townSlug, filterKeys, labelKeyFor) {
  return townIndexPlaces(townPlaceIndex(places, towns, labelKeyFor, filterKeys), townSlug, filterKeys);
}

/**
 * The address a town category row shows: the place's own, else the one the business index (data/business-slugs.json)
 * holds for it. The static list and the live list both go through this, so a row reads the same before and after boot.
 */
function townPlaceAddress(place, businessAddress) {
  return (place && place.address) || businessAddress || "";
}

/**
 * The heading over a category page's list: "Pubs, nearest the centre first" while the town centre stands in for the reader
 * (the static page always, and the live list until a real location is shared), "Pubs, nearest you first" once it is.
 */
function townCategoryResultsHeading(def, fromCentre = true) {
  return `${def.label}, nearest ${fromCentre ? "the centre" : "you"} first`;
}

/** The line under a walk list's heading: "Nearest the centre of Loughton first", "Nearest you first" ("Nearest High Beach first" with no town and no real location). */
function walksOriginCaption(town, fromCentre) {
  if (!fromCentre) return "Nearest you first";
  return town ? `Nearest the centre of ${town.name} first` : "Nearest High Beach first";
}

// Markup shared by the static pages and the live app (`escape` is escapeHtml, `iconHtml` the app's icon markup),
// so the pre-boot list and the booted one are drawn the same way and nothing shifts at the handoff.

/** The "‹ <Town>" breadcrumb back to the town page, with its caption. A full navigation, never an in-app one. */
function townCrumbMarkup(town, iconHtml, escape) {
  return `<div class="town-crumb"><a class="town-crumb-link" href="${escape(townPagePathFor(town.slug))}" data-full-nav>${iconHtml || ""}<span>‹ ${escape(town.name)}</span></a><span class="town-crumb-note">${town.story && town.story.text ? "Town page and story" : "Town page"}</span></div>`;
}

// The sub-filter chips, in the one category order every town surface uses: Pubs, Cafés, Restaurants, Shops (and History and
// plaques, a rail group rather than a chip).
const TOWN_SUBFILTER_CHIP_KEYS = ["pubs", "cafes", "restaurants", "shops"];

/**
 * The sub-filter chips of a town: one link per category that has places, to that category's page. `entries` is
 * [{ def, count, iconHtml }] in any order; `currentKey` is the category on screen.
 */
function townSubfilterMarkup(town, entries, currentKey, escape) {
  const chips = TOWN_SUBFILTER_CHIP_KEYS
    .map((key) => entries.find((entry) => entry.def.key === key))
    .filter((entry) => entry && entry.count > 0)
    .map(({ def, count, iconHtml }) => {
      const on = def.key === currentKey;
      return `<a class="town-subchip${on ? " is-on" : ""}" href="${escape(townCategoryPathFor(town.slug, def))}"${on ? ' aria-current="page"' : ""}>${iconHtml || ""}<span class="town-subchip-label">${escape(def.label)}</span> <span class="town-subchip-count">${count}</span></a>`;
    });
  return chips.length ? `<nav class="town-subchips" aria-label="${escape(`Categories in ${town.name}`)}">${chips.join("")}</nav>` : "";
}

// --- The in-app town context (?town=<slug>, the town sheet, the picker, "Part of") --------------------------------

const TOWN_SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The slug in a `?town=<slug>` query string, or null for none or anything that is not a plain slug. */
function townSlugFromSearch(search) {
  let raw = null;
  try {
    raw = new URLSearchParams(String(search || "")).get("town");
  } catch {
    return null;
  }
  return typeof raw === "string" && raw.length <= 40 && TOWN_SLUG_PATTERN.test(raw) ? raw : null;
}

/** The town a query string names among `towns`, or null (an unknown slug is ignored, never guessed). */
function townFromSearch(towns, search) {
  const slug = townSlugFromSearch(search);
  return slug && towns ? towns.find((town) => town.slug === slug) || null : null;
}

/** "Part of <Town>": the place screen's row to the town page. A full navigation, never an in-app one. */
function townPartOfMarkup(town, iconHtml, escape) {
  return `<a class="place-part-of" href="${escape(townPagePathFor(town.slug))}" data-full-nav>${iconHtml || ""}` +
    `<span class="place-part-of-text"><span class="place-part-of-label">Part of</span><span class="place-part-of-name">${escape(town.name)}</span></span>` +
    `<span class="place-part-of-chev" aria-hidden="true">›</span></a>`;
}

/** The first sentence of a town's sourced story, for the town sheet's one line ("" when there is no story). */
function townTagline(town) {
  const text = town && town.story && typeof town.story.text === "string" ? town.story.text.trim() : "";
  if (!text) return "";
  const sentence = /^.*?[.!?](?=\s|$)/.exec(text);
  return sentence ? sentence[0] : text;
}

/**
 * The line under the town's name in the town sheet: its tagline and a "Read the story" link when the town has a sourced
 * story, otherwise a plain "Town page" link to the same page. Both are full navigations to the town page.
 */
function townSheetLineMarkup(town, escape) {
  const href = escape(townPagePathFor(town.slug));
  const tagline = townTagline(town);
  if (tagline) return `<span class="town-sheet-tagline">${escape(tagline)}</span> <a class="town-sheet-link" href="${href}#story" data-full-nav>Read the story</a>`;
  return `<a class="town-sheet-link" href="${href}" data-full-nav>Town page</a>`;
}

const TOWN_PICKER_VIEW = { width: 300, height: 400 };
const TOWN_PICKER_PALETTE = ["#b8860b", "#2f6f9f", "#a04a2a", "#3d7a4a", "#8a4f9e", "#c0617a", "#3a8f8f", "#7d7d2a", "#556b2f"];

/**
 * The area map as inline SVG: every town's border projected into one box (equirectangular, longitude scaled by latitude),
 * a real polygon drawn solid and an approximate one dashed and lighter. Pure geometry, no map tiles, so it works offline.
 * Returns { svg, positions: { slug: { x, y } } } with the positions as percentages of the box, for the labels the caller overlays.
 */
function townPickerGeometry(towns) {
  const view = TOWN_PICKER_VIEW;
  const rings = towns.map((town) => town.border);
  const all = rings.flat();
  const lons = all.map((p) => p[0]);
  const lats = all.map((p) => p[1]);
  const west = Math.min(...lons);
  const east = Math.max(...lons);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  const pad = 14;
  const lonScale = Math.cos(((south + north) / 2) * Math.PI / 180);
  const spanX = Math.max((east - west) * lonScale, 1e-9);
  const spanY = Math.max(north - south, 1e-9);
  const scale = Math.min((view.width - pad * 2) / spanX, (view.height - pad * 2) / spanY);
  const offsetX = (view.width - spanX * scale) / 2;
  const offsetY = (view.height - spanY * scale) / 2;
  const project = (lon, lat) => [offsetX + (lon - west) * lonScale * scale, offsetY + (north - lat) * scale];
  const positions = {};
  towns.forEach((town) => {
    const [x, y] = project(town.centre.lon, town.centre.lat);
    positions[town.slug] = { x: (x / view.width) * 100, y: (y / view.height) * 100 };
  });
  // Larger towns underneath, so a small town inside a big one's border is still reachable.
  const order = towns.map((town, index) => ({ town, index, area: (town.bounds[2] - town.bounds[0]) * (town.bounds[3] - town.bounds[1]) }))
    .sort((a, b) => b.area - a.area);
  const paths = order.map(({ town, index }) => {
    const colour = TOWN_PICKER_PALETTE[index % TOWN_PICKER_PALETTE.length];
    const solid = town.borderQuality === "osm_polygon";
    const stride = Math.max(1, Math.ceil(town.border.length / 140));
    const d = town.border.filter((_, i) => i % stride === 0).map(([lon, lat], i) => { const [x, y] = project(lon, lat); return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`; }).join("") + "Z";
    return `<path class="town-picker-shape${solid ? "" : " is-approximate"}" data-town-pick="${town.slug}" d="${d}" fill="${colour}" fill-opacity="${solid ? 0.32 : 0.2}" stroke="${colour}" stroke-width="${solid ? 2.2 : 1.6}"${solid ? "" : ' stroke-dasharray="5 4"'} stroke-linejoin="round"/>`;
  }).join("");
  const svg = `<svg class="town-picker-svg" viewBox="0 0 ${view.width} ${view.height}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">${paths}</svg>`;
  return { svg, positions };
}

/**
 * The town picker's body: the area map with one real button per town over it (its icon and name), then "Tap a town on the
 * map, or pick from the list." and a chip per town. `current` is the town in force (marked), `iconFor(town)` the icon markup.
 */
function townPickerMarkup(towns, current, iconFor, escape) {
  const { svg, positions } = townPickerGeometry(towns);
  const labels = towns.map((town) => {
    const at = positions[town.slug];
    const on = current === town.slug;
    return `<button class="town-picker-label${on ? " is-current" : ""}" type="button" data-town-pick="${escape(town.slug)}" style="left:${at.x.toFixed(2)}%;top:${at.y.toFixed(2)}%"${on ? ' aria-current="true"' : ""}>${iconFor(town) || ""}<span>${escape(town.name)}</span></button>`;
  }).join("");
  const chips = towns.map((town) => {
    const on = current === town.slug;
    return `<li><button class="town-picker-chip${on ? " is-current" : ""}" type="button" data-town-pick="${escape(town.slug)}"${on ? ' aria-current="true"' : ""}>${escape(town.name)}</button></li>`;
  }).join("");
  const clear = current
    ? `<button class="town-picker-clear" type="button" data-town-pick="">Show the whole forest</button>`
    : "";
  return `<div class="town-picker-map">${svg}${labels}</div><p class="town-picker-hint">Tap a town on the map, or pick from the list.</p>${towns.some((town) => town.borderQuality !== "osm_polygon") ? `<p class="town-picker-legend">Dashed outline = approximate boundary</p>` : ""}<ul class="town-picker-chips">${chips}</ul>${clear}`;
}

// --- The towns the app has loaded (data/towns.json) ---------------------------------------------------------
// `towns` is null until the file arrives; `failed` once the first attempt could not be read in time (offline and
// never cached, or slower than the loader's bound), after which a town path shows the ordinary Nearby list for its
// category rather than waiting. A later arrival (the loader's one retry, or the browser coming back online) is applied
// all the same: setLoadedTowns with a good document clears `failed` and the town-scoped list takes over.
const townsRegistry = { towns: null, failed: false };

function setLoadedTowns(doc) {
  const list = doc && Array.isArray(doc.towns) ? doc.towns.filter((town) => town && typeof town.slug === "string" && Array.isArray(town.border) && Array.isArray(town.bounds) && town.centre) : null;
  townsRegistry.towns = list && list.length ? list : null;
  townsRegistry.failed = !townsRegistry.towns;
}

function loadedTowns() {
  return townsRegistry.towns;
}

function loadedTownBySlug(slug) {
  return townsRegistry.towns ? townsRegistry.towns.find((town) => town.slug === slug) || null : null;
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
    townPlaceIndex,
    townIndexPlaces,
    townCategoryPlaces,
    townPlaceAddress,
    townCategoryResultsHeading,
    walksOriginCaption,
    townCrumbMarkup,
    townSubfilterMarkup,
    TOWN_SUBFILTER_CHIP_KEYS,
    townSlugFromSearch,
    townFromSearch,
    townPartOfMarkup,
    townTagline,
    townSheetLineMarkup,
    townPickerGeometry,
    townPickerMarkup,
    setLoadedTowns,
    loadedTowns,
    loadedTownBySlug,
  };
}
