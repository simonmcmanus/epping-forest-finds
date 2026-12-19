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

/** A town's About tab shows a Trees tile only when this many veteran trees stand inside its border (data/towns.json `treeCount`, kept by scripts/sync-town-tree-counts.js). */
const TOWN_TREE_TILE_MIN = 10;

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
  return build({
    current: current === "about" ? "places" : current,
    hrefs: { places: townTabPathFor(town.slug, "about"), nearby: townTabPathFor(town.slug, "nearby"), walks: townTabPathFor(town.slug, "walks") },
    label: `${town.name} sections`,
    // The town's own page is its About tab; the forest-wide strips call the same first tab Places.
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
 * The count tiles of the About tab: `explore.stats` is [{ href, count, label, iconHtml }] (see townStatEntries), one linked tile each,
 * then a walks tile when walks start here. "" when no stats are given (the sentence is used instead).
 */
function townStatsMarkup(town, explore, walks, area, escape, iconHtml) {
  const stats = (explore && explore.stats) || null;
  if (!stats) return "";
  const entries = stats.filter((stat) => stat.count > 0);
  // Trees are not a place category with a page of its own: the tile opens the town's Nearby list with the Trees chip on (data-town-chip).
  const trees = Number(town.treeCount) || 0;
  if (trees >= TOWN_TREE_TILE_MIN) entries.push({ href: townTabPathFor(town.slug, "nearby"), count: trees.toLocaleString("en-GB"), label: trees === 1 ? "tree" : "trees", chip: "trees", iconHtml: typeof iconHtml === "function" ? iconHtml("tree", "app-icon") : "" });
  if (walks > 0) entries.push({ href: townWalksPathFor(town.slug), count: walks, label: walks === 1 ? "walk" : "walks", iconHtml: typeof iconHtml === "function" ? iconHtml("walks-walking", "app-icon") : "" });
  if (!entries.length) return "";
  const level = headingLevelOf(explore);
  const tiles = entries.map((stat) => `<li><a class="town-stat" href="${escape(stat.href)}"${stat.chip ? ` data-town-chip="${escape(stat.chip)}"` : ""}>${stat.iconHtml ? `<span class="town-stat-icon" aria-hidden="true">${stat.iconHtml}</span>` : ""}<strong class="town-stat-count">${escape(String(stat.count))}</strong> <span class="town-stat-label">${escape(stat.label)}</span></a></li>`).join("");
  return `<section class="town-stats" aria-labelledby="townStatsHeading"><h${level} class="detail-section-heading sr-only" id="townStatsHeading">In the ${area}</h${level}><ul class="town-stats-list">${tiles}</ul></section>`;
}

/** Stat entries for townAboutMarkup from [{ def, count, iconHtml }] (the category defs of js/towns.js): the tile links to the category page. */
function townStatEntries(town, entries) {
  return entries.filter((entry) => entry.count > 0).map((entry) => ({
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
    metaParts: tagline ? [escape(tagline)] : [],
    chevron: true,
    escape,
  });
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
  "town-chingford": [125, 115], "town-woodford": [99, 146], "town-wanstead": [144, 100], "town-leytonstone": [148, 52], "town-high-beach": [146, 99],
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

/** Town pages and individual place pages use the same monarch card and the same design-system classes. */
function townRoyalMarkup(town, escape, iconHtml) {
  return royalFactMarkup(town, escape, iconHtml);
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

/** What people can do in the forest: the line under "Epping Forest" in the forest-wide headers (Places, Nearby, Walks). 34 characters so it fits one line beside the sign on a 360px phone. */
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

// Places the plaques that name each town on the towns map so none covers another. Pure geometry, in whatever unit the caller uses
// (canvas px). Each plaque is { slug, x, y, width, height, current } with (x, y) its wanted centre. A plaque goes where it is wanted
// when that is clear (clamped inside `view`), otherwise to the nearest free spot on a `step` grid, so it stays beside its town. The
// current town is placed first; several fixed greedy orders are tried and the one that clears every plaque with the least total movement wins, so the result never depends
// on the order given. Returns
// { slug: { x, y } } as top-left corners. A plaque with no free spot within `reach` keeps its clamped wanted spot.
const _placeSpotCache = new Map();
// The last placement, kept for the next frame: the map redraws every animation frame, most with nothing moved. The key is every input the
// placement reads (each plaque's slug, wanted centre, size and current flag; the view; the options), so a pan, zoom, resize, new name width
// or a different open town is a miss and the result is always what a fresh run would give. The returned object is shared: callers read it only.
let _placedPlaques = null;
function townPlaquesKey(plaques, view, options) {
  return [view.x, view.y, view.width, view.height, options.margin, options.gap, options.step, options.reach, townRectsKey(options.avoid),
    ...plaques.map((p) => `${p.slug}:${p.x}:${p.y}:${p.width}:${p.height}:${p.current ? 1 : 0}`)].join("|");
}
// `avoid` is a list of { x, y, w, h } rectangles (the reader's dot and its "You" chip) that no plaque may cover.
function townRectsKey(rects) {
  return (rects || []).map((r) => `${r.x},${r.y},${r.w},${r.h}`).join(";");
}
function townRectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
function placeTownPlaques(plaques, view, options = {}) {
  const { margin = 0, gap = 0, step = 8, reach = 220, avoid = [] } = options;
  const key = townPlaquesKey(plaques, view, { margin, gap, step, reach, avoid });
  if (_placedPlaques && _placedPlaques.key === key) return _placedPlaques.result;
  const result = placeTownPlaquesUncached(plaques, view, { margin, gap, step, reach, avoid });
  _placedPlaques = { key, result };
  return result;
}
function placeTownPlaquesUncached(plaques, view, { margin = 0, gap = 0, step = 8, reach = 220, avoid = [] } = {}) {
  const rings = Math.ceil(reach / step);
  const spotKey = `${rings}|${step}`;
  let spots = _placeSpotCache.get(spotKey);
  if (!spots) {
    spots = [];
    for (let ix = -rings; ix <= rings; ix += 1) {
      for (let iy = -rings; iy <= rings; iy += 1) {
        const d = Math.hypot(ix, iy);
        if (d <= rings) spots.push({ dx: ix * step, dy: iy * step, d, ix, iy });
      }
    }
    spots.sort((a, b) => a.d - b.d || a.iy - b.iy || a.ix - b.ix);
    _placeSpotCache.clear();
    _placeSpotCache.set(spotKey, spots);
  }
  const bySlug = (a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  // One greedy pass in a given order; counts the plaques it could not clear.
  const attempt = (order) => {
    const placed = avoid.map((r) => ({ x: r.x, y: r.y, width: r.w, height: r.h }));
    const out = {};
    let stuck = 0, moved = 0;
    for (const plaque of order) {
      const { width, height } = plaque;
      const fits = (left, top) => left >= view.x + margin - 0.01 && top >= view.y + margin - 0.01
        && left + width <= view.x + view.width - margin + 0.01 && top + height <= view.y + view.height - margin + 0.01
        && !placed.some((o) => left < o.x + o.width + gap && o.x < left + width + gap && top < o.y + o.height + gap && o.y < top + height + gap);
      const wantLeft = clamp(plaque.x - width / 2, view.x + margin, view.x + view.width - width - margin);
      const wantTop = clamp(plaque.y - height / 2, view.y + margin, view.y + view.height - height - margin);
      let left = wantLeft, top = wantTop, found = false;
      for (const spot of spots) {
        if (fits(wantLeft + spot.dx, wantTop + spot.dy)) { left = wantLeft + spot.dx; top = wantTop + spot.dy; found = true; break; }
      }
      if (!found) stuck += 1;
      moved += Math.hypot(left - wantLeft, top - wantTop) ** 2;
      placed.push({ x: left, y: top, width, height });
      out[plaque.slug] = { x: left, y: top };
    }
    return { out, stuck, moved };
  };
  const first = (a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0);
  const orders = [
    (a, b) => first(a, b) || a.y - b.y || bySlug(a, b),
    (a, b) => first(a, b) || b.y - a.y || bySlug(a, b),
    (a, b) => first(a, b) || b.width - a.width || a.y - b.y || bySlug(a, b),
    (a, b) => first(a, b) || a.x - b.x || a.y - b.y || bySlug(a, b),
    (a, b) => first(a, b) || b.x - a.x || a.y - b.y || bySlug(a, b),
    (a, b) => first(a, b) || a.width - b.width || a.y - b.y || bySlug(a, b),
    (a, b) => first(a, b) || Math.abs(a.y - view.y - view.height / 2) - Math.abs(b.y - view.y - view.height / 2) || bySlug(a, b),
  ];
  let best = null;
  for (const compare of orders) {
    const result = attempt(plaques.slice().sort(compare));
    if (!best || result.stuck < best.stuck || (result.stuck === best.stuck && result.moved < best.moved)) best = result;
  }
  return best.out;
}

// Whether one tier of plaques is good enough to draw: every label whose anchor is inside `view` ends within `tolerance` (plus half its
// height) of that anchor, and no two overlap. `boxes` carry { slug, x, y, width, height } (wanted centre), `spots` is placeTownPlaques' result.
// A label that sits far from its town reads as another town's, so the caller drops to a smaller tier instead.
function townLabelAnchorInView(box, view) {
  return box.x >= view.x && box.x <= view.x + view.width && box.y >= view.y && box.y <= view.y + view.height;
}
// Labels whose anchor is outside the view are ignored: they are clamped to the view edge, where they would stack and fail a tier for towns the
// user cannot see. An empty list fits.
// `avoid` rectangles (the reader's dot and "You" chip) must stay uncovered: a tier with a label over one does not fit.
function townLabelsFit(boxes, spots, view, tolerance, avoid = []) {
  const shown = boxes.filter((box) => townLabelAnchorInView(box, view));
  for (const box of shown) {
    const spot = spots[box.slug];
    if (avoid.some((r) => townRectsOverlap({ x: spot.x, y: spot.y, w: box.width, h: box.height }, r))) return false;
    if (Math.hypot(spot.x + box.width / 2 - box.x, spot.y + box.height / 2 - box.y) > tolerance + box.height / 2) return false;
    for (const other of shown) {
      if (other === box) continue;
      const o = spots[other.slug];
      if (spot.x < o.x + other.width && o.x < spot.x + box.width && spot.y < o.y + other.height && o.y < spot.y + box.height) return false;
    }
  }
  return true;
}

// Badge pills (the one connected label of a town on the places map: a name chip with the town's painted badge breaking out of one end).
// `towns` come in any order, each { slug, x, y (the town's anchor), size, current, width (the whole pill with its badge), height (the badge's
// height, the tallest part), badgeWidth }. Every town keeps its badge: first each badge alone is reserved on the anchor (nudged just clear of
// `avoid`, the reader's dot and "You" chip, and kept in `view`). Then, current town first and then larger towns, a town takes its whole pill at
// the first spot, nearest its anchor, that stays in view and covers nothing reserved, placed or avoided: badge on the anchor with the pill
// running right, then the mirror with the pill running left, then the same two at each grid offset within `reach`. A town with no such spot
// stays badge-only (named false), so names are dropped, never overlapped. Returns { slug: { x, y, side, named } } as top-left corners of
// the badge alone, or of the whole pill, with side "right" (badge at the left end) or "left".
function placeTownBadgePills(towns, view, { margin = 0, gap = 0, step = 4, reach = 24, avoid = [] } = {}) {
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const inView = (r) => r.x >= view.x + margin - 0.01 && r.y >= view.y + margin - 0.01 && r.x + r.w <= view.x + view.width - margin + 0.01 && r.y + r.h <= view.y + view.height - margin + 0.01;
  const hits = (a, b, g) => a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;
  const rank = (a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || b.size - a.size || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  const order = towns.slice().sort(rank);
  const offsets = [{ dx: 0, dy: 0, d: 0 }];
  const rings = Math.ceil(reach / step);
  for (let ix = -rings; ix <= rings; ix += 1) for (let iy = -rings; iy <= rings; iy += 1) {
    const d = Math.hypot(ix, iy) * step;
    if ((ix || iy) && d <= reach) offsets.push({ dx: ix * step, dy: iy * step, d });
  }
  offsets.sort((a, b) => a.d - b.d || a.dy - b.dy || a.dx - b.dx);
  // Each badge alone, on its anchor.
  const badges = {};
  for (const t of order) {
    const w = t.badgeWidth, h = t.height;
    const home = { x: clamp(t.x - w / 2, view.x + margin, view.x + view.width - w - margin), y: clamp(t.y - h / 2, view.y + margin, view.y + view.height - h - margin), w, h };
    let rect = home;
    if (avoid.some((r) => hits(rect, r, 0))) {
      for (const o of offsets) {
        const r = { ...home, x: home.x + o.dx, y: home.y + o.dy };
        if (inView(r) && !avoid.some((a) => hits(r, a, 0))) { rect = r; break; }
      }
    }
    badges[t.slug] = rect;
  }
  const out = {};
  for (const t of order) out[t.slug] = { x: badges[t.slug].x, y: badges[t.slug].y, side: "right", named: false };
  const placed = [];
  for (const t of order) {
    const w = t.width, h = t.height;
    const home = badges[t.slug];
    const others = order.filter((o) => o !== t).map((o) => badges[o.slug]);
    for (const o of offsets) {
      let spot = null;
      for (const side of ["right", "left"]) {
        const x = side === "right" ? t.x - t.badgeWidth / 2 + o.dx : t.x + t.badgeWidth / 2 - w + o.dx;
        const r = { x, y: clamp(t.y - h / 2, view.y + margin, view.y + view.height - h - margin) + o.dy, w, h };
        if (!inView(r)) continue;
        if (avoid.some((a) => hits(r, a, 0)) || others.some((b) => hits(r, b, gap)) || placed.some((b) => hits(r, b, gap))) continue;
        spot = { x: r.x, y: r.y, side, named: true };
        break;
      }
      if (spot) { out[t.slug] = spot; placed.push({ x: spot.x, y: spot.y, w, h }); break; }
    }
    if (!out[t.slug].named) placed.push(home);
  }
  return out;
}

// Places each town's name beside its pin on the smallest towns-map form. `pins` come in priority order, each { slug, x, y, nameWidth,
// nameHeight } (pin centre); `icon` is the pin's size and `gap` the space between pin and name. A name takes the first of below, right,
// left, above that stays inside `view` and clears every pin and every name already placed; with no such spot it is dropped (null) and
// the pin stays. Returns { slug: { x, y } | null } as top-left corners.
function placeTownPinNames(pins, view, { icon = 0, gap = 0, avoid = [] } = {}) {
  const taken = pins.map((pin) => ({ x: pin.x - icon / 2, y: pin.y - icon / 2, w: icon, h: icon })).concat(avoid);
  const clear = (r) => r.x >= view.x && r.x + r.w <= view.x + view.width && r.y >= view.y && r.y + r.h <= view.y + view.height
    && !taken.some((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h);
  const out = {};
  for (const pin of pins) {
    const w = pin.nameWidth, h = pin.nameHeight;
    const spot = [
      { x: pin.x - w / 2, y: pin.y + icon / 2 + gap },
      { x: pin.x + icon / 2 + gap, y: pin.y - h / 2 },
      { x: pin.x - icon / 2 - gap - w, y: pin.y - h / 2 },
      { x: pin.x - w / 2, y: pin.y - icon / 2 - h - gap },
    ].map((o) => ({ ...o, w, h })).find(clear);
    if (spot) taken.push(spot);
    out[pin.slug] = spot ? { x: spot.x, y: spot.y } : null;
  }
  return out;
}

// Moves each pin whose `icon`-sized box covers an `avoid` rectangle the shortest way that leaves it just clear (`pad` extra), staying
// inside `view` where it can. Returns new pins; those already clear are returned unchanged.
function nudgeTownPinsClear(pins, view, { icon = 0, pad = 0, avoid = [] } = {}) {
  return pins.map((pin) => {
    let { x, y } = pin;
    for (const r of avoid) {
      const box = () => ({ x: x - icon / 2, y: y - icon / 2, w: icon, h: icon });
      if (!townRectsOverlap(box(), r)) continue;
      const options = [
        { x: r.x - pad - icon / 2, y }, { x: r.x + r.w + pad + icon / 2, y },
        { x, y: r.y - pad - icon / 2 }, { x, y: r.y + r.h + pad + icon / 2 },
      ].map((o) => ({ ...o, d: Math.hypot(o.x - x, o.y - y), inside: o.x - icon / 2 >= view.x && o.x + icon / 2 <= view.x + view.width && o.y - icon / 2 >= view.y && o.y + icon / 2 <= view.y + view.height }))
        .sort((a, b) => (b.inside ? 1 : 0) - (a.inside ? 1 : 0) || a.d - b.d);
      x = options[0].x; y = options[0].y;
    }
    return x === pin.x && y === pin.y ? pin : { ...pin, x, y };
  });
}

// The plaque tier is offered only once the map is zoomed well past the towns overview (`overviewScale`, the scale that frames every town), so the
// overview itself always shows compact chips (or pins) and never the large plaques, however much room a wide screen leaves.
const TOWN_PLAQUE_ZOOM_FACTOR = 1.6;
function townLabelTierNames(scale, overviewScale, factor = TOWN_PLAQUE_ZOOM_FACTOR) {
  return overviewScale > 0 && scale >= overviewScale * factor ? ["plaque", "chip"] : ["chip"];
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
    placeTownPlaques,
    townLabelsFit,
    townLabelAnchorInView,
    townLabelDecision,
    placeTownPinNames,
    placeTownBadgePills,
    nudgeTownPinsClear,
    townLabelTierNames,
    TOWN_PLAQUE_ZOOM_FACTOR,
    townForPoint,
    townPlaceIndex,
    townIndexPlaces,
    townCategoryPlaces,
    townCategoryResultsHeading,
    walksOriginCaption,
    townCrumbMarkup,
    forestCrumbMarkup,
    TOWN_SUBFILTER_CHIP_KEYS,
    townWalksRoute,
    townWalksPathFor,
    TOWN_TREE_TILE_MIN,
    townTabPathFor,
    townTabsMarkup,
    townAboutMarkup,
    townStatEntries,
    townExploreMarkup,
    townNeighbours,
    royalFactMarkup,
    royalSourcesMarkup,
    royalSourceItems,
    townRoyalMarkup,
    townLocatedInMarkup,
    townRowMarkup,
    listCtaMarkup,
    townTagline,
    townSheetLineMarkup,
    sheetTaglineMarkup,
    forestSheetLineMarkup,
    FOREST_TAGLINE,
    setLoadedTowns,
    loadedTowns,
    loadedTownBySlug,
  };
}
