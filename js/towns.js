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
  { kind: "group", key: "history", label: "History and plaques", noun: "historic places and plaques", singular: "historic place or plaque", titleNoun: "history sites", titleSingular: "history site" },
];

/** The count tiles that always lead a town's About tab, in this order (a tile with nothing to count is left out). The trees tile counts notable trees: data/towns.json `treeCount` (veteran, kept by scripts/sync-town-tree-counts.js) plus the public and protected town trees. */
const TOWN_FIXED_TILE_KEYS = ["trees", "pubs", "walks", "history"];
/** Shown under the notable trees count, for a town whose public trees are known but whose orders are not. */
const NO_PROTECTED_TREE_DATA = "No protected tree data yet for this town";
/** The tiles under the fixed ones fill the grid up to this many (an even number, so the two-column grid has no orphan). */
const TOWN_TILE_TOTAL = 6;

/**
 * Which count tiles a town shows, in order: its fixed tiles that have something to count (notable trees, pubs, walks, history sites),
 * then the categories with the most items, filled up to TOWN_TILE_TOTAL; ties keep the order given. The total is always even: when it
 * would be odd the last tile is dropped rather than leaving one on its own. `tiles` is [{ key, count, ... }] in any order.
 */
function selectTownStatTiles(tiles) {
  const present = (tiles || []).filter((tile) => tile && tile.count > 0);
  const fixed = TOWN_FIXED_TILE_KEYS.map((key) => present.find((tile) => tile.key === key)).filter(Boolean);
  const others = present.filter((tile) => !TOWN_FIXED_TILE_KEYS.includes(tile.key))
    .map((tile, index) => ({ tile, index })).sort((a, b) => (b.tile.count - a.tile.count) || (a.index - b.index)).map((item) => item.tile);
  const chosen = fixed.concat(others).slice(0, TOWN_TILE_TOTAL);
  if (chosen.length % 2) chosen.pop();
  return chosen;
}

const TOWN_CATEGORY_PATH_PATTERN = /^\/places\/([a-z0-9-]+)\/([a-z0-9-]+)\/?$/;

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

/** { townSlug, categorySlug, def } for /places/<town>/<category>/ (a known category only), else null. */
function townCategoryRoute(pathname) {
  const match = TOWN_CATEGORY_PATH_PATTERN.exec(String(pathname || ""));
  if (!match) return null;
  const def = townCategoryDefForSlug(match[2]);
  return def ? { townSlug: match[1], categorySlug: match[2], def } : null;
}

/** "/places/<town>/" and "/places/<town>/<category>/": the town page and a category page of it. */
function townPagePathFor(townSlug) {
  return `/places/${townSlug}/`;
}
function townCategoryPathFor(townSlug, def) {
  return `/places/${townSlug}/${townCategorySlug(def)}/`;
}

/**
 * "10 pubs in the parish", "1 pub in the parish". "In the area" for a place that is not a parish, and for any town whose
 * border is not a parish border (an approximate shape or an ONS ward union).
 */
function townCategoryCountLine(def, count, town) {
  const area = town && (town.parish === false || town.borderQuality === "approximate");
  return `${count} ${count === 1 ? def.singular : def.noun} in ${area ? "the area" : "the parish"}`;
}

/** "Pubs in Loughton". */
function townCategoryHeading(def, town) {
  return `${def.label} in ${town.name}`;
}

// Each ring's edges by the strip of latitude they cross, made the first time a ring is asked about: a border has hundreds of
// edges and a town page asks about thousands of trees, and only a few of the edges cross the latitude of any one of them.
const RING_STRIPS = 128;
const _ringStrips = new WeakMap();
function ringStrips(ring) {
  let known = _ringStrips.get(ring);
  if (known) return known;
  let south = Infinity, north = -Infinity;
  for (const [, lat] of ring) { south = Math.min(south, lat); north = Math.max(north, lat); }
  const per = RING_STRIPS / (north - south || 1);
  const stripOf = (lat) => Math.min(RING_STRIPS - 1, Math.floor((lat - south) * per));
  const strips = Array.from({ length: RING_STRIPS }, () => []);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    for (let k = stripOf(Math.min(yi, yj)); k <= stripOf(Math.max(yi, yj)); k += 1) strips[k].push(xi, yi, xj, yj);
  }
  _ringStrips.set(ring, (known = { south, north, stripOf, strips }));
  return known;
}

/** Ray casting. `ring` is a closed ring of [lon, lat], which is not changed after; a point exactly on an edge may fall either side. */
function pointInRing(ring, lon, lat) {
  const { south, north, stripOf, strips } = ringStrips(ring);
  if (!(lat >= south && lat <= north)) return false;
  const edges = strips[stripOf(lat)];
  let inside = false;
  for (let i = 0; i < edges.length; i += 4) {
    const xi = edges[i], yi = edges[i + 1], xj = edges[i + 2], yj = edges[i + 3];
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
 * The town label under a point on the places map, or null. `labels` are the drawn label rects { slug, x, y, w, h } in draw order
 * (the last is on top), `minSize` the smallest tap target in the same units. A point inside a label's drawn rect belongs to
 * the topmost such label; otherwise a label's rect grown to at least minSize x minSize (centred) catches it, topmost first,
 * so a grown margin never steals from a neighbour's visible label.
 */
function townLabelAt(labels, x, y, minSize = 0) {
  if (!labels) return null;
  for (let i = labels.length - 1; i >= 0; i -= 1) {
    const l = labels[i];
    if (x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) return l;
  }
  for (let i = labels.length - 1; i >= 0; i -= 1) {
    const l = labels[i];
    const gx = Math.max(0, (minSize - l.w) / 2), gy = Math.max(0, (minSize - l.h) / 2);
    if (x >= l.x - gx && x <= l.x + l.w + gx && y >= l.y - gy && y <= l.y + l.h + gy) return l;
  }
  return null;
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

/** The same pill on a town page, leaving the town for the whole forest: "‹ Epping Forest" (the Places overview, /places/). */
function forestCrumbMarkup() {
  return `<div class="town-crumb"><a class="town-crumb-link" href="/places/" aria-label="Back to Epping Forest"><span aria-hidden="true">‹ Epping Forest</span></a></div>`;
}

/** The "‹ <Town>" back pill in the panel header's top-right corner (text only: a badge that small is not legible). A plain link; the app opens it in place (js/nav.js). */
function townCrumbMarkup(town, escape) {
  return `<div class="town-crumb"><a class="town-crumb-link" href="${escape(townPagePathFor(town.slug))}" aria-label="Back to ${escape(town.name)}"><span aria-hidden="true">‹ ${escape(town.name)}</span></a></div>`;
}

/**
 * Where a panel header (`section`) has its back pill: in the corner beside a title that leaves it room ("inline"), or on a row of its own
 * above the title ("stacked", the CSS default). Measured, not guessed: the title's real lines against the pill's box. The app asks again
 * whenever they change (js/inspector.js fitTownCrumb). A generated page carries the text of this function in a script right behind its
 * header (scripts/generate-find-pages.js), so it lies from its first paint as the app will have it: nothing in here but the page itself.
 */
function fitCrumbPill(section) {
  const crumb = section && typeof section.querySelector === "function" ? section.querySelector(":scope > .town-crumb") : null;
  const title = document.getElementById("inspectorTitle");
  if (!crumb || !title) return;
  // A walk's back pill always has its own row above the title (it never shares the title's row, so it cannot overlap it).
  if (crumb.hasAttribute("data-crumb-stacked")) { section.dataset.crumb = "stacked"; return; }
  section.dataset.crumb = "inline";
  const chip = crumb.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(title);
  const gap = 4;
  const collides = [...range.getClientRects()].some((line) => line.width > 0 && line.right > chip.left - gap && line.left < chip.right + gap && line.bottom > chip.top - 2 && line.top < chip.bottom + 2);
  if (collides) section.dataset.crumb = "stacked";
}

// The category order every town surface uses: Pubs, Cafés, Restaurants, Shops (and History and plaques, a rail group rather than a chip).
const TOWN_SUBFILTER_CHIP_KEYS = ["pubs", "cafes", "restaurants", "shops"];

// --- The in-app town context (/places/<slug>/walks/, the town sheet, the picker, "Located in") ----------------------

const TOWN_SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TOWN_WALKS_PATH_PATTERN = /^\/places\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/(nearby|walks))?\/?$/;

/**
 * { townSlug, tab } for /places/<town>/ (About), /places/<town>/nearby/ and /places/<town>/walks/ (the town page's three tabs: the
 * app page itself), else null.
 */
function townWalksRoute(pathname) {
  const match = TOWN_WALKS_PATH_PATTERN.exec(String(pathname || ""));
  if (!match || match[1].length > 40) return null;
  // Without the walks beta there is no Walks tab: /places/<town>/walks/ is the town page.
  // While the feature answer is still unknown (a first visit) the Walks tab stays: the answer decides (applyFeatureGates, js/app.js).
  const answered = typeof communityFeaturesKnown !== "function" || communityFeaturesKnown();
  const walksOff = answered && typeof walksEnabled === "function" && !walksEnabled();
  return { townSlug: match[1], tab: match[2] === "walks" && walksOff ? "about" : match[2] || "about" };
}

/** "/places/<town>/walks/": the town page's Walks tab. */
function townWalksPathFor(townSlug) {
  return `/places/${townSlug}/walks/`;
}

function townTabPathFor(townSlug, tab) {
  return tab === "nearby" ? `/places/${townSlug}/nearby/` : tab === "walks" ? townWalksPathFor(townSlug) : townPagePathFor(townSlug);
}

/** The town page's tab strip (the shared js/section-tabs.js strip, town-scoped addresses). `current` is "about" (the town's own page, whose tab reads About), "nearby" or "walks". */
function townTabsMarkup(town, current, escape, { walks = true } = {}) {
  const build = typeof sectionTabsMarkup === "function" ? sectionTabsMarkup : require("./section-tabs.js").sectionTabsMarkup;
  const order = typeof TOWN_SECTION_TABS !== "undefined" ? TOWN_SECTION_TABS : require("./section-tabs.js").TOWN_SECTION_TABS;
  return build({
    tabs: order,
    current: current === "about" ? "places" : current,
    hrefs: { places: townTabPathFor(town.slug, "about"), nearby: townTabPathFor(town.slug, "nearby"), walks: townTabPathFor(town.slug, "walks") },
    label: `${town.name} sections`,
    // The town's own page is its About tab (first on a town strip); the forest-wide strips call the same tab Places.
    placesLabel: "About",
    walks,
    escape,
  });
}

/**
 * The About tab's block (the live app and the generated town page build it here, so the page and the booted app read the same):
 * the sourced story when the town has one, the facts line and the way on to Nearby. `counts` is ["10 pubs", ...] for the
 * categories with places; `walks` the number of walks starting here (the live beta only).
 */
// The shared Sources block lives in js/shared.js (a browser global; the build requires the same file).
function sourcesSectionFor(items, level) {
  const build = typeof sourcesSectionHtml === "function" ? sourcesSectionHtml : require("./shared.js").sourcesSectionHtml;
  return build(items, { heading: "Sources", level });
}

function townAboutMarkup(town, counts, walks, escape, iconHtml, explore = {}) {
  const name = escape(town.name);
  const area = town.parish === false || town.borderQuality === "approximate" ? "area" : "parish";
  const facts = counts.length
    ? `Our map shows ${escape(counts.join(", "))} in the ${area}${walks ? `, and ${walks} ${walks === 1 ? "walk starts" : "walks start"} here` : ""}.`
    : "";
  const story = town.story && town.story.text
    ? townFreeTextMarkup(townStoryHtml(town.story, escape), townFigureMarkup(town, escape, iconHtml))
    : "";
  const stats = townStatsMarkup(town, explore, walks, area, escape, iconHtml);
  // The sources close the page, under the neighbouring places and the way on to the forest.
  const sources = town.story && town.story.text && (town.story.sources || []).length
    ? sourcesSectionFor(town.story.sources.map((source) => ({ url: source.url, title: source.label })), headingLevelOf(explore))
    : "";
  // The section's own heading is visually hidden (the tab strip and the header already say which town this is) but is there for
  // heading navigation; the sections under it follow it one level down.
  const level = headingLevelOf(explore);
  return `<section class="town-about" aria-label="About ${name}"><h${level} class="sr-only">About ${name}</h${level}>${stats || (facts ? `<p class="town-about-facts">${facts}</p>` : "")}${story}${townRoyalMarkup(town, escape, iconHtml)}${townExploreMarkup(town, explore, escape, iconHtml)}${townExploreLinkMarkup()}${sources}</section>`;
}

/**
 * The one "notable trees" figure: veteran, public-realm and protected trees together (the build keeps a tree out of two of them).
 * The town tile (the town's totals) and the Nearby heading (the trees listed) both count through here, so the figure and
 * its no-protected-data note cannot differ in rule.
 */
function notableTrees({ veteran = 0, ordinary = 0, protected: protectedCount = 0 }) {
  const count = (Number(veteran) || 0) + (Number(ordinary) || 0) + (Number(protectedCount) || 0);
  return { count, label: count === 1 ? "notable tree" : "notable trees" };
}

/**
 * The count tiles of the About tab: `explore.stats` is [{ href, count, label, iconHtml }] (see townStatEntries), one linked tile each,
 * then a walks tile when walks start here. "" when no stats are given (the sentence is used instead).
 */
function townStatsMarkup(town, explore, walks, area, escape, iconHtml) {
  const stats = (explore && explore.stats) || null;
  if (!stats) return "";
  const all = stats.filter((stat) => stat.count > 0);
  // Trees are not a place category with a page of their own: the tile opens the town's Nearby list with the Trees chip on (data-town-chip).
  // Veteran, public-realm and protected trees are one count here; the build leaves no tree in two of them.
  const townTrees = (explore && explore.townTrees) || {};
  const ordinary = Number(townTrees.ordinary) || 0;
  const protectedCount = Number(townTrees.protected) || 0;
  const trees = notableTrees({ veteran: town.treeCount, ordinary, protected: protectedCount });
  // Without the public and protected counts the veteran figure is not the total, so it is not called one.
  if (explore && explore.treeCountsMissing) trees.label = trees.count === 1 ? "veteran tree" : "veteran trees";
  const treesNote = (explore && explore.treeCountsNote) || "";
  if (trees.count > 0) all.push({ key: "trees", href: townTabPathFor(town.slug, "nearby"), count: trees.count, label: trees.label, chip: "trees", note: ordinary > 0 && !protectedCount ? NO_PROTECTED_TREE_DATA : "", iconHtml: typeof iconHtml === "function" ? iconHtml("tree", "app-icon") : "" });
  if (walks > 0) all.push({ key: "walks", href: townWalksPathFor(town.slug), count: walks, label: walks === 1 ? "walk" : "walks", iconHtml: typeof iconHtml === "function" ? iconHtml("walks-waymarked", "app-icon") : "" });
  const entries = selectTownStatTiles(all);
  if (!entries.length) return treesNote;
  const level = headingLevelOf(explore);
  const tiles = entries.map((stat) => `<li><a class="town-stat" href="${escape(stat.href)}"${stat.chip ? ` data-town-chip="${escape(stat.chip)}"` : ""}>${stat.iconHtml ? `<span class="town-stat-icon" aria-hidden="true">${stat.iconHtml}</span>` : ""}<strong class="town-stat-count">${escape(typeof stat.count === "number" ? stat.count.toLocaleString("en-GB") : String(stat.count))}</strong> <span class="town-stat-label">${escape(stat.label)}</span>${stat.note ? ` <span class="source-note town-stat-note">${escape(stat.note)}</span>` : ""}</a></li>`).join("");
  return `<section class="town-stats" aria-labelledby="townStatsHeading"><h${level} class="detail-section-heading sr-only" id="townStatsHeading">In the ${area}</h${level}><ul class="town-stats-list">${tiles}</ul>${treesNote}</section>`;
}

/** Stat entries for townAboutMarkup from [{ def, count, iconHtml }] (the category defs of js/towns.js): the tile links to the category page. */
function townStatEntries(town, entries) {
  return entries.filter((entry) => entry.count > 0).map((entry) => ({
    key: entry.def.key,
    href: townCategoryPathFor(town.slug, entry.def),
    count: entry.count,
    label: entry.count === 1 ? (entry.def.titleSingular || entry.def.singular) : (entry.def.titleNoun || entry.def.noun),
    iconHtml: entry.iconHtml || "",
  }));
}

/**
 * A story's text with each place it names (story.links: [{ text, id }], id being a place's id in the place data) as a link to
 * that place: /nearby/#place=id:<id>, the address the app gives a selected place. The live app follows it (js/nav.js) and the
 * map moves to the place; with no JavaScript it is still a real link. Only the first mention of each text is linked.
 */
function townStoryHtml(story, escape) {
  const text = String(story.text);
  const found = [];
  for (const link of story.links || []) {
    const start = text.indexOf(link.text);
    if (start >= 0 && !found.some((other) => start < other.end && start + link.text.length > other.start)) found.push({ start, end: start + link.text.length, link });
  }
  found.sort((a, b) => a.start - b.start);
  let html = "";
  let at = 0;
  for (const { start, end, link } of found) {
    const href = `/nearby/#${new URLSearchParams({ place: `id:${link.id}` }).toString()}`;
    html += `${escape(text.slice(at, start))}<a class="town-story-link" href="${escape(href)}">${escape(link.text)}</a>`;
    at = end;
  }
  return html + escape(text.slice(at));
}

/** The towns that sit next to `town`: its curated `neighbours` slugs from data/towns.json (real adjacency), in that order. */
function townNeighbours(town, towns) {
  const bySlug = new Map((towns || []).map((other) => [other.slug, other]));
  return ((town && town.neighbours) || [])
    .map((slug) => bySlug.get(slug))
    .filter((other) => other && other.slug !== town.slug);
}

/**
 * The About tab's crawl path out: "Neighbouring places", each a signpost row styled as the place screen's "Located in" row (the same
 * classes). `explore.neighbours` is [{ slug, name, signpost }]; the live app and the generated page build it with townNeighbours, so
 * the handoff changes nothing on screen. The town's category pages are one tap away on the Nearby tab and in the sitemap.
 */
function headingLevelOf(explore) {
  // Under the sheet's own heading (an h2 in the app, the page's h1 on a generated page, which asks for 2).
  return explore && explore.headingLevel === 2 ? 2 : 3;
}

function townExploreMarkup(town, explore, escape, iconHtml) {
  return townNeighboursMarkup(town, explore, escape, iconHtml);
}

/** "Explore the forest": the way on to the towns map, at the foot of the About tab (it used to sit in the sheet's header). */
function townExploreLinkMarkup() {
  return listCtaMarkup({ href: "/places/", label: "Explore the forest", attrs: "data-explore-forest" });
}

/** The shared "list footer CTA": an optional follow-on row at the foot of a list (optional icon, bold label, arrow) drawn as a quiet boxless link.
 *  label is static copy; iconHtml is trusted markup from appIconHtml. */
function listCtaMarkup({ href, label, iconHtml = "", icon = "", attrs = "" }) {
  const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const glyph = iconHtml || icon;
  const iconPart = glyph ? `<span class="list-cta-icon" aria-hidden="true">${glyph}</span>` : "";
  return `<p class="list-cta"><a class="list-cta-link" href="${esc(href)}"${attrs ? ` ${attrs}` : ""}>${iconPart}<span class="list-cta-title">${esc(label)}</span><span class="list-cta-arrow" aria-hidden="true">\u2192</span></a></p>`;
}

/** One town row: exactly the Nearby tile (.nearest-item, the "Places close by" markup) with the town's crest as its icon and the tagline
 *  on one line. The forest Places list (a button that opens the town in place) and a town's
 *  Neighbouring places (a link) both draw it. */
function townRowMarkup({ href, slug, name, tagline, iconHtml }, escape) {
  const build = typeof nearestTileHtml === "function" ? nearestTileHtml : require("./shared.js").nearestTileHtml;
  return build({
    tag: href ? "a" : "button",
    href,
    classes: href ? "nearby-link town-row town-neighbour" : "nearby-link town-row",
    attrs: `data-forest-town="${escape(slug)}"`,
    iconHtml: iconHtml || undefined,
    name,
    metaParts: [tagline].filter(Boolean).map((part) => escape(part)),
    chevron: true,
    escape,
  });
}

/** How far the reader must move from the fix the Places list was last sorted for before it sorts again (metres), so rows do not reshuffle on every GPS tick. */
const TOWN_ORDER_HYSTERESIS_METRES = 250;

/**
 * The fix the Places list is sorted for: `anchor` kept while `fix` ({ latitude, longitude }) is within the hysteresis of it,
 * else `fix` (the first real fix, or one more than 250 m away). No fix gives null, so the list falls back to file order.
 * `distance` is distanceMetres (lat1, lon1, lat2, lon2), passed in so this file stays free of other scripts.
 */
function nextTownAnchor(anchor, fix, distance) {
  if (!fix || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)) return null;
  if (anchor && distance(anchor.latitude, anchor.longitude, fix.latitude, fix.longitude) <= TOWN_ORDER_HYSTERESIS_METRES) return anchor;
  return { latitude: fix.latitude, longitude: fix.longitude };
}

/** [{ town, metres }] nearest first by distance from `anchor` to each town's centre; ties keep file order. With no anchor: file order, metres null. */
function townsNearestFirst(towns, anchor, distance) {
  const rows = (towns || []).map((town, index) => ({
    town,
    index,
    metres: anchor && town.centre ? distance(anchor.latitude, anchor.longitude, town.centre.lat, town.centre.lon) : null,
  }));
  if (!anchor) return rows.map(({ town }) => ({ town, metres: null }));
  rows.sort((a, b) => (a.metres === null) - (b.metres === null) || (a.metres - b.metres) || (a.index - b.index));
  return rows.map(({ town, metres }) => ({ town, metres }));
}

function townNeighboursMarkup(town, explore, escape, iconHtml) {
  const neighbours = (explore && explore.neighbours) || [];
  if (!neighbours.length) return "";
  const rows = neighbours.map((other) => `<li>${townRowMarkup({
    href: townPagePathFor(other.slug), slug: other.slug, name: other.name, tagline: other.tagline,
    iconHtml: typeof iconHtml === "function" && other.signpost ? iconHtml(other.signpost, "app-icon") : "",
  }, escape)}</li>`).join("");
  const level = headingLevelOf(explore);
  return `<nav class="town-neighbours" aria-labelledby="neighboursHeading"><h${level} class="detail-section-heading" id="neighboursHeading">Neighbouring places</h${level}><ul class="nearest-list related-cards">${rows}</ul></nav>`;
}

/** Display size (CSS px, width then height) of each town picture: the trimmed artwork keeps its own proportions, scaled so the pictures carry about the same visual weight (wide ones are wider, tall ones taller). */
const TOWN_FIGURE_SIZES = {
  "town-epping": [119, 121], "town-buckhurst-hill": [122, 118], "town-loughton": [124, 116], "town-theydon-bois": [85, 150],
  "town-chingford": [125, 115], "town-woodford": [99, 146], "town-wanstead": [144, 100], "town-leytonstone": [148, 52], "town-high-beach": [146, 99], "town-leyton": [142, 94], "town-walthamstow": [148, 61], "town-waltham-abbey": [148, 87],
};

/**
 * The town's landmark picture (its `icon`, the artwork that used to head the sheet; the header now shows the signpost), as a figure
 * in the About body: fixed width and height (the artwork's own proportions) so nothing shifts, lazy, no extra request beyond the icon's own file. Omitted when the town has no
 * picture of its own, or it is the same file as the signpost.
 */
function townFigureMarkup(town, escape, iconHtml) {
  if (!town.icon || town.icon === town.signpost || typeof iconHtml !== "function") return "";
  const [figureWidth, figureHeight] = TOWN_FIGURE_SIZES[town.icon] || [112, 112];
  const image = iconHtml(town.icon, "town-about-image").replace("<img ", `<img width="${figureWidth}" height="${figureHeight}" `).replace(/loading="eager"/, 'loading="lazy"').replace(/decoding="sync"/, 'decoding="async"');
  return image ? `<span class="town-about-figure free-text-figure" data-town-figure>${image}</span>` : "";
}

/**
 * Free text (the story), with an optional picture set into it at the top left and the words wrapping on its right (css/inspector.css floats
 * .free-text-figure left). Without a picture it is just the paragraph. `figureHtml` is townFigureMarkup(); the picture is decorative.
 */
function townFreeTextMarkup(textHtml, figureHtml) {
  return `<p class="free-text">${figureHtml || ""}${textHtml}</p>`;
}

/**
 * A place or town's royal fact, as a compact card in the tree detail's colours: the sentence (it names the monarch), with the year inside it as slightly larger
 * bold text, and the monarch's portrait on its badge (the crown where there is no portrait) at the bottom right, the sentence wrapping around it.
 * `iconHtml(name, className)` draws a registry icon; the live app and the generated page pass their own, so the page and the booted app read the same.
 */
function royalFactMarkup(subject, escape, iconHtml) {
  const royal = subject && subject.royal;
  if (!royal || !royal.fact) return "";
  const draw = typeof iconHtml === "function" ? iconHtml : () => "";
  const picture = royal.icon && String(royal.icon).startsWith("monarch-")
    ? `<span class="tree-history-badge"><span class="tree-history-disc"></span><span class="tree-history-shine"></span><span class="tree-history-ring"></span><span class="tree-history-clip">${draw(royal.icon, "tree-history-icon tree-history-portrait")}</span></span>`
    : draw(royal.icon || "crown", "tree-history-icon");
  // The year is the first occurrence of `figure` in the sentence (the data validator guarantees it is there), wrapped as an inline bold text.
  const at = royal.figure ? royal.fact.indexOf(royal.figure) : -1;
  const sentence = at < 0 ? escape(royal.fact)
    : `${escape(royal.fact.slice(0, at))}<span class="town-royal-year">${escape(royal.figure)}</span>${escape(royal.fact.slice(at + royal.figure.length))}`;
  // .town-royal-fact is a flow root (css/inspector.css): the spacer pushes the floated badge to the bottom right, and the text wraps beside it.
  const card = `<div class="tree-detail town-royal" data-town-royal><div class="tree-measurement-story"><p class="town-royal-fact"><span class="town-royal-spacer" aria-hidden="true"></span><span class="town-royal-aside" aria-hidden="true">${picture}</span>${sentence}</p></div></div>`;
  return card;
}

/** The http(s) sources behind a place's royal fact, as shared-block items ({ url, title }). Towns carry none. */
function royalSourceItems(subject) {
  const sources = subject && subject.royal && Array.isArray(subject.royal.sources) ? subject.royal.sources : [];
  return sources.filter((source) => source && /^https?:\/\//i.test(String(source.url || ""))).map((source) => ({ url: source.url, title: source.label }));
}

/**
 * The one "Sources" section at the bottom of a place page, listing every public source for its facts (the shared sourcesSectionHtml block:
 * each link a .sources-row opening in a new tab). "" when there are none, so towns and pubs without a fact render nothing.
 */
function royalSourcesMarkup(subject, level = 3) {
  const items = royalSourceItems(subject);
  if (!items.length) return "";
  const build = typeof sourcesSectionHtml === "function" ? sourcesSectionHtml : require("./shared.js").sourcesSectionHtml;
  return build(items, { heading: "Sources", level });
}

/** Town pages and individual place pages use the same monarch card and the same design-system classes. A town's card names its town
 *  (data-town-royal), so the app can tell whose monarch is on screen. */
function townRoyalMarkup(town, escape, iconHtml) {
  return royalFactMarkup(town, escape, iconHtml).replace("data-town-royal", `data-town-royal="${escape(town.slug)}"`);
}

/** "Located in": the place and tree screens' link to the town page. A standard section heading over one shared Places row (the town's
 *  crest, name and first sentence); the heading and list are siblings so the panel's own section spacing applies. */
function townLocatedInMarkup(town, iconHtml, escape) {
  const row = townRowMarkup({ href: townPagePathFor(town.slug), slug: town.slug, name: town.name, tagline: townTagline(town), iconHtml }, escape);
  return `<h3 class="detail-section-heading">Located in</h3><ul class="nearest-list related-cards" aria-label="Located in"><li>${row}</li></ul>`;
}

/** The town's short tagline (data/towns.json `tagline`), for the Places list, neighbour rows and the panel header. A town with no
 *  tagline falls back to the first sentence of its sourced story ("" when there is no story either). */
function townTagline(town) {
  if (town && typeof town.tagline === "string" && town.tagline.trim()) return town.tagline.trim();
  const text = town && town.story && typeof town.story.text === "string" ? town.story.text.trim() : "";
  if (!text) return "";
  const sentence = /^.*?[.!?](?=\s|$)/.exec(text);
  return sentence ? sentence[0] : text;
}

/** The one line under a sheet header's name (a town's tagline, the forest's): one line, never wraps, links nowhere. */
function sheetTaglineMarkup(text, escape) {
  return text ? `<span class="town-sheet-tagline">${escape(text)}</span>` : "";
}

/** The line under the town's name in the town sheet's header. */
function townSheetLineMarkup(town, escape) {
  return sheetTaglineMarkup(townTagline(town), escape);
}

/** The one heading Places, Nearby and Walks show across the whole forest (the product name), so switching between the tabs changes only the content. */
const FOREST_TOP_LEVEL_TITLE = "Epping Forest Finds";

/** What people can do in the forest: the line under the forest-wide title in the forest-wide headers (Places, Nearby, Walks). 34 characters so it fits one line beside the sign on a 360px phone. */
const FOREST_TAGLINE = "Explore the forest and its history";

/** The forest-wide header's line: the same markup as a town's tagline. */
function forestSheetLineMarkup(escape) {
  return sheetTaglineMarkup(FOREST_TAGLINE, escape);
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

function townLabelAnchorInView(box, view) {
  return box.x >= view.x && box.x <= view.x + view.width && box.y >= view.y && box.y <= view.y + view.height;
}
// Grid offsets (nearest first, then upward, then leftward) within `reach`, built once per step and reach: placement runs for every tier on a miss.
const _badgeOffsets = new Map();
function townBadgeOffsets(step, reach) {
  const key = `${step}|${reach}`;
  let offsets = _badgeOffsets.get(key);
  if (offsets) return offsets;
  offsets = [{ dx: 0, dy: 0, d: 0 }];
  const rings = Math.ceil(reach / step);
  for (let ix = -rings; ix <= rings; ix += 1) for (let iy = -rings; iy <= rings; iy += 1) {
    const d = Math.hypot(ix, iy) * step;
    if ((ix || iy) && d <= reach) offsets.push({ dx: ix * step, dy: iy * step, d });
  }
  offsets.sort((a, b) => a.d - b.d || a.dy - b.dy || a.dx - b.dx);
  if (_badgeOffsets.size > 8) _badgeOffsets.clear();
  _badgeOffsets.set(key, offsets);
  return offsets;
}

// Badge pills (the one connected label of a town on the places map: a name chip with the town's painted badge breaking out of one end).
// `towns` come in any order, each { slug, x, y (the town's anchor), size, current, width (the whole pill with its badge), height (the badge's
// height, the tallest part), badgeWidth }. Every town keeps its badge: first each badge alone is reserved on the anchor (nudged just clear of
// `avoid`, the reader's dot and "You" chip, and kept in `view`). Then, current town first and then larger towns, a town takes its whole pill at
// the first spot, nearest its anchor, that stays in view and covers nothing reserved, placed or avoided: badge on the anchor with the pill
// running right, then the mirror with the pill running left, then the same two at each grid offset within `reach`. A town with no such spot
// stays badge-only (named false), so names are dropped, never overlapped. Returns { slug: { x, y, side, named } } as top-left corners of
// the badge alone, or of the whole pill, with side "right" (badge at the left end) or "left". Reserved badges also keep a `gap` apart from each other.
// (A badge with no free spot within `reach` stays on its anchor.)
function placeTownBadgePills(towns, view, { margin = 0, gap = 0, step = 4, reach = 24, avoid = [] } = {}) {
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const inView = (r) => r.x >= view.x + margin - 0.01 && r.y >= view.y + margin - 0.01 && r.x + r.w <= view.x + view.width - margin + 0.01 && r.y + r.h <= view.y + view.height - margin + 0.01;
  const hits = (a, b, g) => a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;
  const rank = (a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || b.size - a.size || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  const order = towns.slice().sort(rank);
  const offsets = townBadgeOffsets(step, reach);
  // Each badge alone, on its anchor, nudged clear of the avoided rectangles and of the badges already reserved (a small pad apart).
  const badges = {};
  const reserved = [];
  for (const t of order) {
    const w = t.badgeWidth, h = t.height;
    const home = { x: clamp(t.x - w / 2, view.x + margin, view.x + view.width - w - margin), y: clamp(t.y - h / 2, view.y + margin, view.y + view.height - h - margin), w, h };
    const clear = (r) => !avoid.some((a) => hits(r, a, 0)) && !reserved.some((b) => hits(r, b, gap));
    let rect = home;
    if (!clear(home)) {
      for (const o of offsets) {
        const r = { ...home, x: home.x + o.dx, y: home.y + o.dy };
        if (inView(r) && clear(r)) { rect = r; break; }
      }
    }
    badges[t.slug] = rect;
    reserved.push(rect);
  }
  const out = {};
  for (const t of order) out[t.slug] = { x: badges[t.slug].x, y: badges[t.slug].y, side: "right", named: false };
  const placed = [];
  for (const t of order) {
    const w = t.width, h = t.height;
    const homeY = clamp(t.y - h / 2, view.y + margin, view.y + view.height - h - margin);
    const touchesOtherBadge = (r) => { for (const o of order) if (o !== t && hits(r, badges[o.slug], gap)) return true; return false; };
    for (const o of offsets) {
      let spot = null;
      for (const side of ["right", "left"]) {
        const x = side === "right" ? t.x - t.badgeWidth / 2 + o.dx : t.x + t.badgeWidth / 2 - w + o.dx;
        const r = { x, y: homeY + o.dy, w, h };
        if (!inView(r)) continue;
        if (avoid.some((a) => hits(r, a, 0)) || touchesOtherBadge(r) || placed.some((b) => hits(r, b, gap))) continue;
        spot = { x: r.x, y: r.y, side, named: true };
        break;
      }
      if (spot) { out[t.slug] = spot; placed.push({ x: spot.x, y: spot.y, w, h }); break; }
    }
    if (!out[t.slug].named) placed.push(badges[t.slug]);
  }
  return out;
}

// A town label's size is a property of the screen, never of the zoom, the pan or how crowded the map is: phones (the map no wider than the
// app's bottom-sheet breakpoint, 760 css px, the same one the inspector's media query uses) always use the compact tier, wider screens always the
// chip tier. Names that do not fit drop to badge-only per town (`placeTownBadgePills`); nothing else adapts.
const TOWN_PHONE_MAX_WIDTH = 760;
function townLabelTierFor(viewWidthCss) {
  return viewWidthCss > 0 && viewWidthCss <= TOWN_PHONE_MAX_WIDTH ? "compact" : "chip";
}

// The whole label decision (tier and spots) from the last frame, reused while its key (view, dpr, each town's anchor, size and current flag) is
// unchanged, so a still map does no placement or text measuring. `compute` runs only on a miss; the result is shared and read-only.
let _townLabelMemo = null;
function townLabelDecision(key, compute) {
  if (_townLabelMemo && _townLabelMemo.key === key) return _townLabelMemo.value;
  const value = compute();
  _townLabelMemo = { key, value };
  return value;
}

function loadedTowns() {
  return townsRegistry.towns;
}

/** True once loading the towns has failed, so nothing should go on waiting for them. */
function townsLoadFailed() {
  return townsRegistry.failed;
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
    townFreeTextMarkup,
    townCategoryPathFor,
    townCategoryCountLine,
    townCategoryHeading,
    pointInRing,
    pointInTown,
    townLabelAnchorInView,
    townLabelDecision,
    placeTownBadgePills,
    townLabelTierFor,
    TOWN_PHONE_MAX_WIDTH,
    townForPoint,
    townLabelAt,
    townPlaceIndex,
    townIndexPlaces,
    townCategoryPlaces,
    townCategoryResultsHeading,
    walksOriginCaption,
    townCrumbMarkup,
    forestCrumbMarkup,
    fitCrumbPill,
    TOWN_SUBFILTER_CHIP_KEYS,
    townWalksRoute,
    townWalksPathFor,
    TOWN_FIXED_TILE_KEYS,
    TOWN_TILE_TOTAL,
    selectTownStatTiles,
    townTabPathFor,
    townTabsMarkup,
    notableTrees, townAboutMarkup,
    townStatEntries,
    townExploreMarkup,
    townNeighbours,
    royalFactMarkup,
    royalSourcesMarkup,
    royalSourceItems,
    townRoyalMarkup,
    townLocatedInMarkup,
    townRowMarkup,
    nextTownAnchor,
    townsNearestFirst,
    TOWN_ORDER_HYSTERESIS_METRES,
    listCtaMarkup,
    townTagline,
    townSheetLineMarkup,
    sheetTaglineMarkup,
    forestSheetLineMarkup,
    FOREST_TAGLINE,
    FOREST_TOP_LEVEL_TITLE,
    setLoadedTowns,
    loadedTowns,
    loadedTownBySlug,
  };
}
