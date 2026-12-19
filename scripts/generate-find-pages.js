#!/usr/bin/env node
"use strict";

/**
 * Generates one crawlable category page per POI filter subfilter -- e.g.
 * nearby/pubs/index.html, served at /nearby/pubs/ -- plus one per top-level
 * group (nearby/food/, nearby/transport/, ...), pre-filtering Nearby to every
 * subfilter in it at once. Both kinds live under /nearby/ rather than /find/
 * because that is the UI they land on -- the Nearby screen, pre-filtered --
 * and /find/ is reserved for individual businesses and points of interest,
 * not categories. Both kinds template off the real app.html rather than
 * writing a separate static page. The result IS the app: same DOM,
 * same <script src> list, same CSS. Only the <head>'s SEO tags and the
 * inspector's initial (pre-boot) content are swapped in, so a crawler or a
 * visitor arriving before JS has booted sees real, specific content, and
 * js/app.js's filterKeysFromFindPath() then reads the category (or, for a
 * group page, every category in it) straight out of the URL path once it
 * does boot, pre-filtering Nearby to it -- no separate marketing page, no
 * redirect through /nearby.
 *
 * A category's count is exactly what the map would show for it: this
 * reuses the weekly report's own classification
 * (scripts/report/map-inventory.js, which loads js/categories.js's real
 * rules), rather than recomputing it separately and risking the two
 * drifting apart.
 *
 * Run directly: node scripts/generate-find-pages.js
 * Also exported for tests (see test/find-pages.test.js).
 * Wired into `npm run build` alongside generate-sitemap.js.
 */

const fs = require("node:fs");
const path = require("node:path");

const { buildInventory, loadAppRules } = require("./report/map-inventory.js");
const { escapeHtml, replaceOnce, customizeConsentBannerText } = require("./lib/html-template.js");
const { staticNearestTileHtml } = require("./lib/static-nearest-tile.js");
const { listBusinessesForFilterKey, loadEvents, entryPagePath } = require("./generate-business-pages.js");
const { slugFor } = require("./lib/category-slug.js");
const { loadTowns, placesByTown } = require("./lib/towns.js");
const { townCategories, townCategoryLinks } = require("./lib/town-categories.js");
const { sectionTabsMarkup } = require("../js/section-tabs.js");
const { loadWalks, publicWalk } = require("./lib/walks.js");
const {
  townCategoryPlaces, townPagePathFor, townCategoryPathFor, townCategoryCountLine, townCategoryHeading,
  townWalksPathFor, townCategoryResultsHeading, townCrumbMarkup, forestCrumbMarkup, townTabsMarkup, townAboutMarkup, townStatEntries, townNeighbours, townTagline, townSheetLineMarkup, forestSheetLineMarkup,
} = require("../js/towns.js");

// These are pure shared rules from js/normalize.js, loaded through the same vm boundary as the
// report inventory. Keeping one copy means the static landing pages and the browser cannot drift
// on their origin, radius, distance text, or direction math.
const SHARED_RULES = loadAppRules();

const SITE_ORIGIN = "https://www.eppingforestfinds.uk";
const SITE_NAME = "Epping Forest Finds";

// The same stand-in origin and radius revealNoRealLocation()/applyDefaultLocation() (js/app.js)
// use live whenever a visitor hasn't shared their own location -- the common case for a reader
// landing on one of these pages cold. Without this, the static list showed every matching place
// in the whole forest (dataset order), while the live Nearby list a reader saw moments later,
// once JS booted, showed only the ~handful within a 30-minute walk of High Beach, nearest first
// -- a reader (or a crawler) saw what looked like two different, disagreeing lists for the same
// page. DEFAULT_LOCATION/LANDING_PAGE_WALKING_DISTANCE_MINUTES come from js/normalize.js through
// SHARED_RULES rather than being copied here, so a future change only needs updating once.
const DEFAULT_LOCATION = SHARED_RULES.DEFAULT_LOCATION;
const LANDING_PAGE_WALKING_RADIUS_METRES = SHARED_RULES.walkingDistanceToMetres(SHARED_RULES.LANDING_PAGE_WALKING_DISTANCE_MINUTES);
// Category pages live under /nearby/ (the screen they pre-filter), never /find/ (reserved for
// individual businesses and points of interest, not yet built).
const CATEGORY_DIR_NAME = "nearby";
const APP_HTML_NAME = "app.html";
// A category slug can never equal one of these: both are real app screens at /nearby/filter
// and /nearby/search, exact-matched ahead of any static file (netlify.toml, server.js) -- a
// subfilter or group key that collided with either would silently never get its own page.
const RESERVED_SLUGS = new Set(["filter", "search"]);

// The exact strings in app.html this generator swaps per page. Matched literally (not by a
// template placeholder app.html doesn't otherwise need) so a future edit to app.html that
// removes one of these breaks the build loudly here, rather than silently generating a page
// that still carries the generic /app meta tags.
const APP_TITLE = "<title>Nearby | Epping Forest Finds</title>";
const APP_DESCRIPTION_META =
  '<meta name="description" content="A free offline map of Epping Forest. Find veteran trees, pubs, cafés, car parks, toilets, paths and stations near you, see where the forest\'s grazing cattle are, and keep working with no phone signal.">';
const APP_CANONICAL = '<link rel="canonical" href="https://www.eppingforestfinds.uk/nearby">';
const APP_OG_TITLE = '<meta property="og:title" content="Epping Forest Finds — offline map of Epping Forest">';
const APP_OG_DESCRIPTION =
  '<meta property="og:description" content="A free offline map of Epping Forest: veteran trees, pubs and cafés, paths, car parks and the forest\'s grazing cattle — working with no phone signal.">';
const APP_OG_IMAGE = '<meta property="og:image" content="https://www.eppingforestfinds.uk/data/icons/icon-512.png">';
const TOWN_OG_IMAGE_ALT = "The Epping Forest Finds app icon: a green oak leaf on a gold tile";
const APP_OG_URL = '<meta property="og:url" content="https://www.eppingforestfinds.uk/nearby">';
const APP_EMPTY_STATE =
  '<p class="empty">All veteran trees are shown. Use your location to mark yourself on the map and select the nearest tree, cow, or place.</p>';
const APP_INSPECTOR_TITLE_EMOJI_HIDDEN =
  '<span id="inspectorTitleEmoji" class="inspector-title-emoji" aria-hidden="true" hidden></span>';
const APP_INSPECTOR_TITLE = '<h2 id="inspectorTitle">Epping Forest Finds</h2>';
const APP_INSPECTOR_TITLE_SECTION = '<div class="inspector-title-section panel-header">';
// The header that carries a back chip. A short title is drawn centred beside the chip ("inline"), a long one below it ("stacked");
// js/inspector.js fitTownCrumb measures the real lines and corrects this length guess once the app boots.
function crumbSection(heading) {
  return APP_INSPECTOR_TITLE_SECTION.replace(">", ` data-crumb="${String(heading).length <= 16 ? "inline" : "stacked"}">`);
}
const APP_INSPECTOR_TYPE = '<p id="inspectorType" class="type"></p>';

// slugFor lives in scripts/lib/category-slug.js so the town pages (scripts/lib/town-categories.js) share it.

// Templates the same "<heading>" (or the product name when unfiltered) + type-line pair selectOverview()/overviewHeadingText()
// (js/inspector.js, js/app.js) render live into #inspectorTitleEmoji/#inspectorTitle/#inspectorType
// -- app.html's own default there is the generic "Epping Forest Finds" placeholder with no icon
// and no type line, which a no-JS visitor (or a crawler) saw until JS replaced it a moment later.
// `heading` is the page-specific half of the title ("Nature", "Pubs & bars") -- null for the
// plain, unfiltered screen, which this generator never builds a page for, so always passed here.
// `typeLine` mirrors overviewHeadingText()'s own default-location phrasing (DEFAULT_LOCATION is
// always the origin at build time), already folding in the "measuring from High Beach, not you"
// fact that used to be its own separate sentence further down the page.
function inspectorHeadingHtml(html, rules, heading, typeLine, titleText = null, typeHtml = null) {
  html = replaceOnce(
    html,
    APP_INSPECTOR_TITLE_EMOJI_HIDDEN,
    APP_INSPECTOR_TITLE_EMOJI_HIDDEN.replace(" hidden></span>", `>${rules.appIconHtml("epping-forest-sign", "app-icon title-icon title-sign")}</span>`),
    "inspector title icon default-hidden state"
  );
  // The live Nearby screen sets nearby-overview on #inspector (selectOverview); matching it here keeps the
  // header and rail the same height before and after boot, so nothing jumps.
  html = replaceOnce(html, '<aside id="inspector" class="inspector">', '<aside id="inspector" class="inspector nearby-overview">', "inspector nearby-overview class");
  // An empty heading is the plain bare-/nearby case, whose live title is the product name (selectOverview, js/inspector.js).
  html = replaceOnce(html, APP_INSPECTOR_TITLE, `<h2 id="inspectorTitle">${titleText ? escapeHtml(titleText) : heading ? escapeHtml(heading) : "Epping Forest Finds"}</h2>`, "inspector title placeholder");
  html = replaceOnce(html, APP_INSPECTOR_TYPE, `<p id="inspectorType" class="type">${typeHtml === null ? escapeHtml(typeLine) : typeHtml}</p>`, "inspector type placeholder");
  return html;
}

// The forest-wide header and its tagline, as the live forest header draws it (selectOverview, js/inspector.js).
function forestHeadingHtml(html, rules, heading) {
  html = inspectorHeadingHtml(html, rules, heading, "", heading ? "Epping Forest" : "Epping Forest Finds", forestSheetLineMarkup(escapeHtml));
  return replaceOnce(html, '<p id="inspectorType" class="type">', '<p id="inspectorType" class="type forest-sheet-line">', "forest sheet line class");
}

// Every named water feature (ponds, streams, lakes), alphabetical -- the same classification
// extractWaterFeatures (js/normalize.js, via loadAppRules) already gives the live app and the
// weekly report's own count, so this list is never a second, separately-computed guess. Named
// water features are few (~100) and individually distinct the way a business is, unlike trees
// below, so they get a real itemized list rather than a breakdown.
function loadWaterFeatures(rules, siteRoot) {
  const envPath = path.join(siteRoot, "data", "local-environment.geojson");
  if (!fs.existsSync(envPath)) return [];
  const data = JSON.parse(fs.readFileSync(envPath, "utf8"));
  // extractWaterFeatures runs inside loadAppRules()'s vm sandbox, so it hands back an array
  // built from that context's own Array constructor -- a different realm's Array than this
  // file's. The spread here copies it into a plain array of this realm before anything chains
  // off it, so the result behaves like an ordinary array everywhere downstream (a cross-realm
  // one looks and prints identically but fails a strict structural comparison, e.g. in tests).
  return [...rules.extractWaterFeatures(data.features || [])]
    .map((water) => ({ name: water.name, key: rules.waterHashKey(water), latitude: water.latitude, longitude: water.longitude }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Every veteran tree with a real position, in the same shape js/loader.js normalizes
// state.trees into (tree.location.wgs84.{latitude,longitude} flattened onto the record, the
// (0,0)-placeholder rows dropped) -- read directly from the on-disk chunked dataset rather than
// through that normalization step, which lives in a file that can't load into loadAppRules()'s
// vm sandbox (it references `document` at module-evaluation time).
function loadTrees(siteRoot) {
  const indexPath = path.join(siteRoot, "data", "trees", "index.json");
  if (!fs.existsSync(indexPath)) return [];
  const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  const trees = [];
  for (const chunk of index.chunks || []) {
    const chunkPath = path.join(siteRoot, chunk.url);
    if (!fs.existsSync(chunkPath)) continue;
    const chunkData = JSON.parse(fs.readFileSync(chunkPath, "utf8"));
    for (const tree of chunkData.trees || []) {
      if (!tree.location || !tree.location.wgs84) continue;
      const latitude = Number(tree.location.wgs84.latitude);
      const longitude = Number(tree.location.wgs84.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
      if (latitude === 0 && longitude === 0) continue;
      trees.push({ ...tree, latitude, longitude });
    }
  }
  return trees;
}

// Every matching item, filtered to LANDING_PAGE_WALKING_RADIUS_METRES of DEFAULT_LOCATION and
// sorted nearest-first -- the same set and order the live Nearby list shows a reader who hasn't
// shared their own location (overviewItemsForActiveFilter, js/app.js). A category with nothing
// that close (a rare subfilter, or a tight radius) falls back to the nearest 3 overall instead of
// an empty list, matching that same live function's own per-filter fallback.
function nearestWithinWalkingRadius(items, getLatLon) {
  const withDistance = items
    .map((item) => {
      const { latitude, longitude } = getLatLon(item);
      return { item, metres: SHARED_RULES.distanceMetres(DEFAULT_LOCATION.latitude, DEFAULT_LOCATION.longitude, latitude, longitude) };
    })
    .filter(({ metres }) => Number.isFinite(metres))
    .sort((a, b) => a.metres - b.metres);
  const withinRadius = withDistance.filter(({ metres }) => metres <= LANDING_PAGE_WALKING_RADIUS_METRES);
  return withinRadius.length ? withinRadius : withDistance.slice(0, 3);
}

// The same card the live Nearby list renders for every place (.nearest-item/.nearest-icon/
// .nearest-content/.nearest-header/.nearest-name/.nearest-footer/.nearest-meta, css/map-ui.css
// -- .nearest-item itself already reused for a plain <a> by relatedCategoryLinksHtml in
// js/inspector.js), not a bare <ul> styled only by the browser's own defaults. Without this, a
// reader -- or a crawler -- saw a plain blue-link list that then visibly reflowed into cards the
// instant JS replaced it with the live Nearby list; now the static page already looks like the
// screen it's showing. metres is optional -- omitted entirely (no footer) rather than shown as
// 0/blank when a caller has no distance to give.
// Footer matches renderNearestItemsHtml (js/app.js) part for part -- passive walking metadata with its walking
// icon, then the type and tree tag, then the direction arrow JS rotates once it knows the bearing
// -- so the live list replaces these cards without any of them changing shape.
function nearestItemCardHtml(href, iconHtml, name, metres, options = {}) {
  return staticNearestTileHtml(SHARED_RULES, href, iconHtml, name, metres, { origin: DEFAULT_LOCATION, ...options });
}

function nearestListHtml(cards) {
  return cards.length ? `<ul class="nearest-list">${cards.map((card) => `<li>${card}</li>`).join("")}</ul>` : "";
}

// Live's own Nearby list, once a reader lands on a /nearby/trees/, /nearby/ponds-streams/ or
// /nearby/nature/ page, isn't a business list or a species breakdown -- it's
// overviewItemsForActiveFilter() (js/app.js) computing each active filter's own nearest matches
// *independently* (nearestWithinWalkingRadius per type below mirrors that function's own
// per-filter "within radius, or the nearest 3 if none are" fallback), concatenating them, sorting
// the combined set by real distance, and capping the display to state.nearestItemsCount (10).
// Trees vastly outnumber the ~100 named water features within any given radius, so on
// /nearby/nature/ that merged, capped list reads as "mostly trees" live -- showing a water-only
// list (or a tree species breakdown) here instead would disagree with what JS actually shows a
// moment later rather than match it, which is exactly the mismatch this function closes.
const NEAREST_ITEMS_COUNT = 10; // state.nearestItemsCount, js/app.js

function natureEntriesForFilterKey(filterKey, enrichment) {
  if (filterKey === "trees") {
    return nearestWithinWalkingRadius(enrichment.trees, (t) => t).map(({ item, metres }) => ({ type: "tree", item, metres }));
  }
  if (filterKey === "ponds_streams") {
    return nearestWithinWalkingRadius(enrichment.waterFeatures, (w) => w).map(({ item, metres }) => ({ type: "water", item, metres }));
  }
  return [];
}

function natureNearestListHtml(filterKeys, enrichment, rules) {
  const entries = filterKeys.flatMap((key) => natureEntriesForFilterKey(key, enrichment));
  if (!entries.length) return "";
  entries.sort((a, b) => a.metres - b.metres);
  const cards = entries.slice(0, NEAREST_ITEMS_COUNT).map(({ type, item, metres }) => {
    if (type === "tree") {
      const icon = rules.treeSpeciesIconHtml(item.commonName, item.latinName) || rules.filterKindEmoji("trees");
      return nearestItemCardHtml(`/nearby/trees/#tree=${encodeURIComponent(rules.treeHashKey(item))}`, icon, rules.treeDisplayName(item), metres, {
        rules, typeLabel: "Tree", tag: rules.treeTagLabel(item), latitude: item.latitude, longitude: item.longitude,
      });
    }
    const icon = rules.filterKindEmoji("ponds_streams");
    return nearestItemCardHtml(`/nearby/ponds-streams/#water=${encodeURIComponent(item.key)}`, icon, item.name, metres, {
      rules, typeLabel: subfilterByKey(rules, "ponds_streams")?.label || "Water", latitude: item.latitude, longitude: item.longitude,
    });
  });
  return nearestListHtml(cards);
}

// The server-rendered equivalent of filterRailHtml() (js/app.js). It deliberately uses anchors
// rather than buttons so a no-JS visitor can still move between category lenses. Once the app
// boots, swapStaticChipsForRail() replaces this exact labelled region with the live button rail.
function subfilterByKey(rules, key) {
  for (const group of rules.FILTER_GROUPS) {
    const found = group.subfilters.find((s) => s.key === key);
    if (found) return found;
  }
  return null;
}

// Walks are a live-only list chip (js/walks.js) inside the "Events & walks" group: no /nearby/walks/ page is generated, so the
// static no-JS rail leaves that chip out of its groups, counts and summary rather than link to a page that does not exist.
const STATIC_RAIL_EXCLUDED_KEYS = new Set(["walks"]);
function staticRailGroups(rules) {
  // The Walks chip is beta-only, so the public group is plain "Events" (the booted rail without the beta reads the same).
  return rules.FILTER_GROUPS
    .map((group) => ({ ...group, label: group.key === "events" ? "Events" : group.label, icon: group.key === "events" ? "event" : group.icon, subfilters: group.subfilters.filter((s) => !STATIC_RAIL_EXCLUDED_KEYS.has(s.key)) }))
    .filter((group) => group.subfilters.length > 0);
}

function allFilterKeys(rules) {
  return staticRailGroups(rules).flatMap((group) => group.subfilters.map((subfilter) => subfilter.key));
}

// Mirrors railSelection(): a set that is empty or covers every category reads as Everything.
function staticRailIconHtml(rules, group, { chosen, everything, open, current }) {
  const shown = group.subfilters.filter((s) => chosen.has(s.key)).length;
  const on = !everything && shown > 0;
  const isOpen = Boolean(open) && open.key === group.key;
  const label = escapeHtml(group.label);
  // The count names every chip the live rail offers for the group, the live-only Walks chip included, so it does not change at boot.
  const total = group.subfilters.length;
  const name = everything ? `${label}: showing everything` : `${label}: ${shown} of ${total} categories shown`;
  const badge = on ? `<span class="rail-ico-n" aria-hidden="true"><span class="rail-n-val">${shown}</span></span>` : "";
  return `<a class="rail-ico${on ? " is-on" : ""}${isOpen ? " is-open" : ""}" href="/nearby/${slugFor(group.key)}/" data-rail-key="${group.key}"${current === group.key ? ' aria-current="page"' : ""} aria-label="${name}"><span class="rail-ico-disc">${rules.appIconHtml(group.icon)}${badge}</span></a>`;
}

// `activeKeys` is the landing's category set; `displayedGroup` the group whose card is open (none on plain
// /nearby); `currentKey` / `currentGroupKey` the subcategory or group the landing is, marked aria-current.
// Chips and icons are links: tapping one opens that landing, the real no-JS equivalent of the live rail's
// in-place save. The card's close and the fold chevron need JS, so they are omitted rather than rendered dead,
// but each leaves an inert, invisible, aria-hidden placeholder of the same size (RAIL_PLACEHOLDER_*), so the
// strip row, the card's count and its edges sit where the booted rail puts them and nothing shifts at boot
// (test/e2e/40-nearby-filter-rail.spec.js checks heights and edges match). There is no Everything link: plain
// /nearby (the logo and the Nearby nav) is where Everything is reached without JS. The count string is the
// same one js/app.js writes (railPeekCountText).
const RAIL_STATIC_CHEVRON = `<svg class="rail-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
// Same key as RAIL_COLLAPSED_KEY in js/app.js ("0" = the reader unfolded the rail); test/find-pages.test.js checks they agree.
const RAIL_COLLAPSED_KEY = "forest-finds-rail-collapsed-v2";
const RAIL_START_FOLDED_SCRIPT = `<script>try{if(localStorage.getItem("${RAIL_COLLAPSED_KEY}")!=="0")document.documentElement.classList.add("rail-start-folded")}catch(e){document.documentElement.classList.add("rail-start-folded")}</script>`;
const RAIL_PLACEHOLDER_FOLD = `<span class="rail-fold rail-ph" aria-hidden="true" inert></span>`;
function staticFilterRailOnlyHtml(rules, { activeKeys = [], displayedGroup = null, currentKey = null, currentGroupKey = null } = {}) {
  const allKeys = allFilterKeys(rules);
  const chosen = new Set(activeKeys.filter((key) => allKeys.includes(key)));
  const everything = chosen.size === 0 || chosen.size >= allKeys.length;
  const current = currentGroupKey;
  const ctx = { chosen, everything, open: displayedGroup, current };
  const icons = staticRailGroups(rules).map((group) => staticRailIconHtml(rules, group, ctx)).join("");
  let peek;
  let liveCount;
  if (displayedGroup) {
    const shown = displayedGroup.subfilters.filter((s) => chosen.has(s.key)).length;
    const count = everything ? "Everything shown · tap one to narrow" : `${shown} of ${displayedGroup.subfilters.length} shown`;
    const label = escapeHtml(displayedGroup.label);
    const chips = displayedGroup.subfilters.map((s) =>
      `<a class="rail-chip${!everything && chosen.has(s.key) ? " is-on" : ""}" href="/nearby/${slugFor(s.key)}/"${currentKey === s.key ? ' aria-current="page"' : ""}>${rules.appIconHtml(s.icon)}<span>${escapeHtml(s.label)}</span>${!everything && chosen.has(s.key) ? '<span class="rail-chip-state"> (shown)</span>' : ""}${rules.RAIL_CHIP_CHECK}</a>`
    ).join("");
    peek = `<div class="rail-peek-wrap" id="railPeek"><div class="rail-peek" role="group" aria-labelledby="railPeekTitle" data-rail-peek="${displayedGroup.key}">` +
      `<span class="rail-peek-title" id="railPeekTitle">${rules.appIconHtml(displayedGroup.icon)}<b>${label}</b></span>` +
      `<div class="rail-peek-chips">${chips}</div></div></div>`;
    liveCount = `<span class="rail-peek-count" aria-live="polite">${count}</span>`;
  } else {
    peek = `<div class="rail-peek-wrap" id="railPeek"><div class="rail-peek" role="group" aria-labelledby="railPeekTitle" data-rail-peek="" hidden>` +
      `<span class="rail-peek-title" id="railPeekTitle"></span><div class="rail-peek-chips"></div></div></div>`;
    liveCount = `<span class="rail-peek-count" aria-live="polite"></span>`;
  }
  // No card open (plain /nearby): the booted rail starts folded to its slim bar unless the reader unfolded it
  // (RAIL_COLLAPSED_KEY). The page is drawn unfolded, so no-JS readers and old browsers keep every category
  // link, and the head script (RAIL_START_FOLDED_SCRIPT) adds .rail-start-folded to <html> before first paint
  // for everyone else; css/inspector.css then draws this stand-in bar, which carries the same summary the live
  // bar shows. A landing's open card means an unfolded rail, drawn as it always was.
  let fold = RAIL_PLACEHOLDER_FOLD;
  if (!displayedGroup) {
    const groups = staticRailGroups(rules).filter((group) => group.subfilters.some((s) => chosen.has(s.key)));
    const names = groups.slice(0, 2).map((group) => group.label).join(", ");
    const rest = groups.length - 2;
    const marks = everything ? "" : `<span class="rail-summary-icons" aria-hidden="true">${groups.map((group) => rules.appIconHtml(group.icon)).join("")}</span>`;
    const text = everything ? "Everything" : (rest > 0 ? `${names} +${rest}` : names);
    fold = `<span class="rail-fold rail-ph" aria-hidden="true" inert><span class="rail-summary">${marks}<span class="rail-summary-text">${escapeHtml(text)}</span></span>${RAIL_STATIC_CHEVRON}</span>`;
  }
  return `<nav class="filter-rail nearby-category-nav" aria-label="Filter nearby places"><div class="rail-strip"><div class="rail-icons" id="railFold">${icons}<span class="rail-ind" aria-hidden="true"></span></div>${fold}</div>${peek}${liveCount}</nav>`;
}

/**
 * The forest-wide Nearby pages (/nearby and its category pages) open with the shared Places | Nearby | Walks strip, as the live
 * screen does (js/section-tabs.js); the Walks tab is a live-only beta feature, so the static page leaves it out.
 */
function staticFilterRailHtml(rules, options) {
  return sectionTabsMarkup({
    current: "nearby",
    hrefs: { places: "/places/", nearby: "/nearby", walks: "/walks" },
    label: "Epping Forest sections",
    walks: false,
    escape: escapeHtml,
  }) + staticFilterRailOnlyHtml(rules, options);
}

function categoryResultsHtml(label, content) {
  return `<section class="nearby-category-results" aria-labelledby="nearbyResultsHeading"><h3 id="nearbyResultsHeading">${escapeHtml(label)} nearby</h3>${content}</section>`;
}

// Same lookup live code's FILTER_SUBFILTERS_BY_KEY does (js/categories.js), rebuilt here since
// loadAppRules() exposes FILTER_GROUPS, not that derived map -- the group containing a given
// subfilter key, for the two pages (cows, events) that don't go through collectPages/renderPage
// and so have no page.groupSlug of their own to read.
function groupContainingSubfilter(rules, subfilterKey) {
  return staticRailGroups(rules).find((g) => g.subfilters.some((s) => s.key === subfilterKey)) || null;
}

// A compact, generic phrase for each top-level group's own page (e.g. /nearby/food/) -- group
// labels alone ("Food", "Transport") don't read as a sentence fragment the way each subfilter's
// hand-picked title does ("pubs and bars"), so these are the group-level equivalent. "events" is
// excluded from inventory.groups already (time-bound, not a map fact -- see map-inventory.js)
// and never reaches this map; a group with no entry here gets no page of its own (see
// collectPages) rather than falling back to its bare label.
const GROUP_TITLES = {
  nature: "trees and water features",
  food: "places to eat, drink and shop",
  transport: "bus stops, stations and car parks",
  history: "historic sites, plaques and memorials",
  locations: "churches, schools, clinics and campsites",
  stories: "local legends, literature, film and art",
};

/** subfilter key -> descriptive phrase ("pubs and bars"), from js/categories.js's own data. */
function buildTitleIndex(rules) {
  const titles = new Map();
  for (const group of rules.FILTER_GROUPS) {
    for (const subfilter of group.subfilters) titles.set(subfilter.key, subfilter.title);
  }
  return titles;
}

// app.html's CSS/JS/icon references are relative ("css/base.css"), which resolves one level
// too deep from a nested path like /nearby/<slug>/ (or /nearby/filter) unless something fixes
// what they resolve against. app.html now carries its own <base href="/"> for exactly this
// reason (see its head), which this generator inherits for free by templating off that file --
// nothing to insert here.

/**
 * Builds the flat list of pages to generate: one per subfilter already in
 * the inventory (which itself excludes "cows", live-tracked with no fixed
 * count, and the whole "events" group, time-bound rather than a map fact),
 * each carrying its sibling subfilters for "See also" cross-links -- plus
 * one page per top-level group (e.g. /nearby/food/), pre-filtering Nearby to
 * every subfilter in it at once. A broader entry point than any single
 * subfilter, and real search volume of its own ("things to do in Epping
 * Forest" reads at this level, not "pubs in Epping Forest"). A group with
 * no phrase in GROUP_TITLES (only "events" today, already excluded from
 * inventory.groups) gets no page of its own. Neither a group's nor a
 * subfilter's slug is ever allowed to collide with /nearby/filter or
 * /nearby/search (RESERVED_SLUGS above).
 */
function collectPages(rules, inventory) {
  const titles = buildTitleIndex(rules);
  const pages = [];
  for (const group of inventory.groups) {
    const groupSlug = slugFor(group.key);
    if (RESERVED_SLUGS.has(groupSlug)) {
      throw new Error(`[generate-find-pages] group slug "${groupSlug}" collides with a /nearby/ app screen`);
    }
    const members = group.subfilters.map((s) => ({ key: s.key, slug: slugFor(s.key), label: s.label }));
    for (const subfilter of group.subfilters) {
      if (RESERVED_SLUGS.has(slugFor(subfilter.key))) {
        throw new Error(`[generate-find-pages] subfilter slug "${slugFor(subfilter.key)}" collides with a /nearby/ app screen`);
      }
      pages.push({
        key: subfilter.key,
        slug: slugFor(subfilter.key),
        label: subfilter.label,
        title: titles.get(subfilter.key) || subfilter.label.toLowerCase(),
        count: subfilter.count,
        groupLabel: group.label,
        groupSlug,
        siblings: members.filter((s) => s.key !== subfilter.key),
      });
    }
    const groupTitle = GROUP_TITLES[group.key];
    if (groupTitle && members.length) {
      pages.push({
        key: group.key,
        slug: groupSlug,
        label: group.label,
        title: groupTitle,
        count: group.subfilters.reduce((sum, s) => sum + s.count, 0),
        isGroup: true,
        members,
      });
    }
  }
  return pages;
}

const NATURE_FILTER_KEYS = new Set(["trees", "ponds_streams"]);

function renderPage(page, appHtml, enrichment = {}) {
  const { waterFeatures = [], trees = [], rules = loadAppRules() } = enrichment;
  // Trailing slash: Netlify's static hosting serves nearby/<slug>/index.html directly only at
  // /nearby/<slug>/, 301-redirecting the bare path to it (the same convention /reports/ already
  // uses, STATIC_PAGES in generate-sitemap.js) -- the canonical/OG/JSON-LD url must be the one
  // actually served, not the one that redirects to it.
  const canonical = `${SITE_ORIGIN}/nearby/${page.slug}/`;
  // The count leads a subfilter's title ("129 Pubs & Bars...") -- a plural noun reads naturally
  // with a number in front, and it's the most concrete, searched-for fact the page has to offer.
  // A group label ("Food", "History") isn't grammatically a plural noun, so its count sits after
  // instead ("Food in Epping Forest -- 1,359 places"). Either way the title states the page's own
  // real content rather than a generic phrase repeated across every category page.
  const titleTag = page.isGroup
    ? `${page.label} in Epping Forest — ${page.count.toLocaleString("en-GB")} places | ${SITE_NAME}`
    : `${page.count.toLocaleString("en-GB")} ${page.label} in Epping Forest | ${SITE_NAME}`;
  const description = `Find all ${page.count} ${page.title} in Epping Forest, mapped and ready to walk to.`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `${page.label} in Epping Forest`,
    description,
    url: canonical,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
    mainEntity: { "@type": "ItemList", numberOfItems: page.count },
  };

  // A subfilter page cross-links sideways to its siblings and up to its own group page -- a
  // group page's own down-links to its members are part of the top pill row instead (typeChipsHtml,
  // via staticFilterRailHtml below).
  const siblingLinks = page.isGroup
    ? ""
    : page.siblings.map((s) => `<a href="/nearby/${escapeHtml(s.slug)}/">${escapeHtml(s.label)}</a>`).join(", ");

  // What a crawler, or a visitor, sees before js/app.js boots and replaces #inspectorBody with
  // the live Nearby list (transitionInspectorBody, js/inspector.js) -- real, specific, crawlable
  // text and links, in the exact spot the app's own "nothing selected yet" message lives today.
  // Every individual business/location in this category within a 30-minute walk of High Beach,
  // nearest first -- the same set and order the live Nearby list shows (nearestWithinWalkingRadius
  // above), not every matching business in the whole forest in dataset order: a reader (or a
  // crawler) comparing the static page against the live one a moment later, once JS boots, must
  // see the same list, not two disagreeing ones. Subfilters outside the confirmed /find/ scope
  // (transport, history, nature, stories) have no entries in the business index, so this is
  // naturally empty for them and the page falls back to the plain summary sentence it always had.
  const businesses = listBusinessesForFilterKey(page.key);
  const nearestBusinesses = nearestWithinWalkingRadius(businesses, (b) => ({ latitude: b.lat, longitude: b.lon }));
  const businessListHtml = businesses.length
    ? nearestListHtml(nearestBusinesses.slice(0, NEAREST_ITEMS_COUNT).map(({ item: b, metres }) =>
        nearestItemCardHtml(entryPagePath(b), rules.filterKindEmoji(b.key), b.name, metres, {
          rules, typeLabel: page.label, latitude: b.lat, longitude: b.lon,
        })
      ))
    : "";

  // Trees and named water features are outside the /find/ business scope above, but get the
  // same real nearest-list treatment -- natureNearestListHtml() replicates
  // overviewItemsForActiveFilter()'s own per-filter radius-or-nearest-3 computation (js/app.js),
  // so a /nearby/trees/, /nearby/ponds-streams/ or /nearby/nature/ landing shows exactly the
  // items, order and (on the nature group page) tree-dominated mix the live Nearby list shows a
  // moment later, not a second, disagreeing guess.
  const natureFilterKeys = page.isGroup
    ? page.members.filter((m) => NATURE_FILTER_KEYS.has(m.key)).map((m) => m.key)
    : (NATURE_FILTER_KEYS.has(page.key) ? [page.key] : []);
  const enrichedListHtml = natureFilterKeys.length
    ? natureNearestListHtml(natureFilterKeys, { trees, waterFeatures }, rules)
    : "";

  const group = page.isGroup
    ? null
    : rules.FILTER_GROUPS.find((g) => g.key === page.groupSlug.replace(/-/g, "_"));
  const displayedGroup = page.isGroup
    ? rules.FILTER_GROUPS.find((candidate) => candidate.key === page.key)
    : group;
  // A group landing selects every category in the group (page.members omits ones with their own page, such as
  // cows), as the booted app does, so the rail's counts and chips agree before and after boot.
  const activeKeys = page.isGroup && displayedGroup ? displayedGroup.subfilters.map((s) => s.key) : page.isGroup ? page.members.map((member) => member.key) : [page.key];
  const chips = staticFilterRailHtml(rules, { activeKeys, displayedGroup, currentKey: page.isGroup ? null : page.key, currentGroupKey: page.isGroup ? page.key : null });

  // A generic "Find all N <title> in Epping Forest, mapped and ready to walk to" lead sentence
  // read as boilerplate filler once a real list (business, tree or water) already sat right
  // below it -- dropped there; kept only for the categories with neither (transport, history,
  // locations, stories), which would otherwise show nothing but pills and a sibling-links
  // paragraph. "Enable location..." moves out entirely: customizeConsentBannerText below folds
  // it into #consentBanner's own copy instead of repeating it as a second, separate ask.
  const hasItemizedList = Boolean(businessListHtml || enrichedListHtml);
  const summarySentence = hasItemizedList
    ? ""
    : `<p>Find all ${page.count} ${escapeHtml(page.title)} in Epping Forest, mapped and ready to walk to.</p>`;

  // "Nearest <Title> around High Beach" mirrors overviewHeadingText()'s walking-radius-off phrasing
  // (js/app.js): a /nearby/<slug>/ page with no real location is a survey of every place in the
  // category (categoryLandingSurvey), so it names no within-radius count. A group page names
  // "selected filters" instead.
  const capitalizedTitle = page.title.charAt(0).toUpperCase() + page.title.slice(1);
  const typeLine = page.isGroup
    ? "Nearest selected filters around High Beach"
    : `Nearest ${capitalizedTitle} around High Beach`;

  const seoContent = chips + categoryResultsHtml(page.label,
    summarySentence +
    businessListHtml +
    enrichedListHtml +
    (page.isGroup
      ? ""
      : (siblingLinks ? `<p>More in <a href="/nearby/${escapeHtml(page.groupSlug)}/">${escapeHtml(page.groupLabel)}</a>: ${siblingLinks}.</p>` : "")));

  let html = appHtml;
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(
    html,
    APP_DESCRIPTION_META,
    `<meta name="description" content="${escapeHtml(description)}">`,
    "meta description"
  );
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(
    html,
    APP_OG_TITLE,
    `<meta property="og:title" content="${escapeHtml(page.label)} in Epping Forest">`,
    "og:title"
  );
  html = replaceOnce(
    html,
    APP_OG_DESCRIPTION,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    "og:description"
  );
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  // app.html's own og:image (a brand icon) is left as-is rather than duplicated here -- two
  // og:image tags would conflict, and most consumers only read the first one anyway.
  html = replaceOnce(
    html,
    "</head>",
    `  <script type="application/ld+json">${jsonLdText(jsonLd)}</script>\n</head>`,
    "</head>"
  );
  html = replaceOnce(html, APP_EMPTY_STATE, seoContent, "initial inspector empty-state paragraph");
  html = inspectorHeadingHtml(html, rules, page.label, typeLine);
  html = customizeConsentBannerText(html, `Enable location to get walking directions and see what's near ${escapeHtml(page.title)}`);
  return html;
}

/**
 * /nearby/events/ -- the one category page map-inventory.js's buildInventory() deliberately
 * excludes from `inventory.groups` (time-bound, not a static map fact; see that file's own
 * comment), so it can't flow through collectPages/renderPage like every other category: there is
 * no "count that's a fact about the forest" the way "130 pubs" is. It still belongs under
 * /nearby/ rather than only at /find/events/ (scripts/generate-business-pages.js) though --
 * "events" is a real filter key (ALL_OVERVIEW_FILTER_KEYS, js/categories.js) and
 * filterKeysFromFindPath (js/app.js) already resolves /nearby/events to it like any other
 * subfilter slug, pre-filtering the live map the same way /nearby/pubs does; the only missing
 * piece was this static page ever existing on disk.
 *
 * Content is deliberately brief and distinct from /find/events/'s fuller listing (title/date only
 * here, full description and source link there) rather than a second copy of the same text --
 * this page's job is the live, pre-filtered map; /find/events/ is the crawlable reference.
 */
function renderEventsPage(appHtml, events, rules = loadAppRules()) {
  const canonical = `${SITE_ORIGIN}/nearby/events/`;
  const titleTag = `${events.length} Events in Epping Forest | ${SITE_NAME}`;
  const description = `${events.length} upcoming and recent events in and around Epping Forest, shown live on the map.`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Events in Epping Forest",
    description,
    url: canonical,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
    mainEntity: { "@type": "ItemList", numberOfItems: events.length },
  };

  const eventListHtml = events.length
    ? `<ul>${events
        .map((e) => `<li>${escapeHtml(e.title)}${e.date ? ` (${escapeHtml(e.date)})` : ""}</li>`)
        .join("")}</ul>`
    : "";

  const seoContent =
    staticFilterRailHtml(rules, { activeKeys: ["events"], displayedGroup: groupContainingSubfilter(rules, "events"), currentKey: "events" }) +
    categoryResultsHtml("Events", `<p>${escapeHtml(description)}</p>` +
      eventListHtml +
      `<p>See the <a href="/find/events/">full events list</a> with descriptions and source links.</p>`);

  let html = appHtml;
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(html, APP_DESCRIPTION_META, `<meta name="description" content="${escapeHtml(description)}">`, "meta description");
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(html, APP_OG_TITLE, `<meta property="og:title" content="Events in Epping Forest">`, "og:title");
  html = replaceOnce(html, APP_OG_DESCRIPTION, `<meta property="og:description" content="${escapeHtml(description)}">`, "og:description");
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  html = replaceOnce(html, "</head>", `  <script type="application/ld+json">${jsonLdText(jsonLd)}</script>\n</head>`, "</head>");
  html = replaceOnce(html, APP_EMPTY_STATE, seoContent, "initial inspector empty-state paragraph");
  html = inspectorHeadingHtml(html, rules, "Events", "Nearest Events around High Beach");
  html = customizeConsentBannerText(html, "Enable location to get walking directions and see what's near you");
  return html;
}

/**
 * /nearby/cows/ -- the other category excluded from inventory.groups (COW_KEY, map-inventory.js):
 * live-tracked from GPS collars via the Nofence API, not a fixed dataset, so there is no count to
 * quote and no list to build at build time the way events' own dates can be. "cows" is still a
 * real filter key (ALL_OVERVIEW_FILTER_KEYS) that filterKeysFromFindPath already resolves like
 * any other subfilter slug, so -- same reasoning as /nearby/events/ above -- the only missing
 * piece was this page ever existing. Exists mainly so other pages (a selected business's own
 * "X min walk to the cows" link, js/inspector.js) have a real destination rather than a 404; its
 * own content is honest about having nothing to enumerate, not padded to look like it does.
 */
function renderCowsPage(appHtml, rules = loadAppRules()) {
  const canonical = `${SITE_ORIGIN}/nearby/cows/`;
  const titleTag = `Grazing Cattle in Epping Forest | ${SITE_NAME}`;
  const description = "Epping Forest's conservation-grazing cattle, tracked live by GPS collar and shown on the map wherever they currently are.";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Grazing Cattle in Epping Forest",
    description,
    url: canonical,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
  };

  const seoContent =
    staticFilterRailHtml(rules, { activeKeys: ["cows"], displayedGroup: groupContainingSubfilter(rules, "cows"), currentKey: "cows" }) +
    categoryResultsHtml("Cows", `<p>${escapeHtml(description)} Positions refresh periodically while online; offline, the map shows the last saved positions, which may be out of date.</p>`);

  let html = appHtml;
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(html, APP_DESCRIPTION_META, `<meta name="description" content="${escapeHtml(description)}">`, "meta description");
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(html, APP_OG_TITLE, `<meta property="og:title" content="Grazing Cattle in Epping Forest">`, "og:title");
  html = replaceOnce(html, APP_OG_DESCRIPTION, `<meta property="og:description" content="${escapeHtml(description)}">`, "og:description");
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  html = replaceOnce(html, "</head>", `  <script type="application/ld+json">${jsonLdText(jsonLd)}</script>\n</head>`, "</head>");
  html = replaceOnce(html, APP_EMPTY_STATE, seoContent, "initial inspector empty-state paragraph");
  html = inspectorHeadingHtml(html, rules, "Cows", "Nearest Cows around High Beach");
  html = customizeConsentBannerText(html, "Enable location to get walking directions and see what's near you");
  return html;
}

/**
 * Bare /nearby -- the plain Nearby screen, DEFAULT_FILTERS (js/app.js: trees, cows, events, pubs, churches, campsites, plaques) for a
 * first-time visitor. Written to its own root file rather than nearby/index.html so Netlify's
 * clean-URL resolution cannot 301 /nearby to /nearby/ and serve this file directly, which would
 * bypass the alpha-gate edge function on /nearby (netlify.toml). Routed to it by /nearby alone.
 *
 * Only the trees part of the default list is static. Cows are live-only (GPS collars via the
 * Nofence API, no build-time source), and the live fallback adds the nearest cows whenever none
 * sit within the radius, so the live list always reflows once JS boots. Events are filtered
 * against the current time (normalizeEventLocations, js/normalize.js), so a build-time list would
 * go stale between deploys; /nearby/events/ covers them. The list is measured from DEFAULT_LOCATION
 * (High Beach), the no-fix origin, so it matches a visitor who has not shared a location. A visitor
 * with a real fix or saved filters sees a live list that differs from this one.
 *
 * The page also carries data-server-rendered-nearby on #inspectorBody. The consent banner and the
 * Filters button stay hidden, as in app.html, until boot reveals them (they do nothing without JS). That marker is what makes boot keep
 * this list on screen until a real location fix -- js/inspector.js, serverRenderedNearbyListStillValid
 * -- so no-JS and JS both show the same list and nothing repaints on load.
 */
const NEARBY_INDEX_FILE_NAME = "nearby-index.html";
// DEFAULT_FILTERS (js/app.js): the filter set a first-time visitor's Nearby list is built from.
const NEARBY_INDEX_FILTERS = ["trees", "cows", "events", "pubs", "churches", "campsites", "plaques"];

function renderNearbyIndexPage(appHtml, enrichment) {
  const { trees = [], rules = loadAppRules() } = enrichment;
  const canonical = `${SITE_ORIGIN}/nearby`;
  const titleTag = `Nearby | ${SITE_NAME}`;
  const description = "Veteran trees within a 30-minute walk of High Beach in Epping Forest, mapped offline. Enable location to measure from where you are.";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Nearby",
    description,
    url: canonical,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
  };
  // Same list the live Nearby screen shows for trees, with the same radius-or-nearest-3 fallback
  // and 10-item cap (natureNearestListHtml, shared with the category pages).
  // Matches overviewHeadingText()'s multi-filter branch for the default origin (js/app.js).
  const typeLine = "Nearest selected filters around High Beach";
  // The forest-wide Nearby tab keeps the header every top-level tab shares ("Epping Forest", nothing under it); its summary line is
  // the first line of the content (overviewSummaryHtml, js/app.js).
  const listHtml = staticFilterRailHtml(rules, { activeKeys: NEARBY_INDEX_FILTERS }) +
    `<p class="source-note nearby-summary">${escapeHtml(typeLine)}</p>` +
    natureNearestListHtml(["trees"], { trees, waterFeatures: [] }, rules);

  let html = appHtml;
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(html, APP_DESCRIPTION_META, `<meta name="description" content="${escapeHtml(description)}">`, "meta description");
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(html, APP_OG_TITLE, `<meta property="og:title" content="Nearby">`, "og:title");
  html = replaceOnce(html, APP_OG_DESCRIPTION, `<meta property="og:description" content="${escapeHtml(description)}">`, "og:description");
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  html = replaceOnce(html, "</head>", `  <script type="application/ld+json">${jsonLdText(jsonLd)}</script>\n  ${RAIL_START_FOLDED_SCRIPT}\n</head>`, "</head>");
  html = replaceOnce(html, APP_EMPTY_STATE, listHtml, "initial inspector empty-state paragraph");
  html = forestHeadingHtml(html, rules, null);
  html = replaceOnce(html, '<div id="inspectorBody" class="inspector-body">', '<div id="inspectorBody" class="inspector-body" data-server-rendered-nearby>', "inspector body marker");
  // The consent card and the Map setup button are JS-only controls: they ship hidden (app.html's
  // own default) and boot reveals them, so a no-JS visitor never sees a button that does nothing.
  return html;
}


// --- Town category pages: /places/<town>/<category>/ ---------------------------------------------
// Each is the app page itself (the same template, DOM and scripts as /nearby/<slug>/) for one category in one
// town, with the inspector's pre-boot content swapped for the real list: every place of that category inside the
// town's border, nearest the TOWN CENTRE first (never the visitor), each with its name, address when the data has
// one and distance, and a visible way back to the town page. js/app.js reads the same path at boot, applies the
// same rule (js/towns.js townCategoryPlaces) and keeps this list on screen until it has a real location.
const TOWN_CATEGORY_DIR_NAME = "places";

/** The town page's tab strip on a category page: the category list is the Nearby tab with one category chosen. */
function townTabsHtml(town) {
  return townTabsMarkup(town, "nearby", escapeHtml, { walks: false });
}

/** The "‹ <Town>" breadcrumb back to the town page, with its caption. A full navigation, never an in-app one. */
function townCrumbHtml(town, rules) {
  return townCrumbMarkup(town, escapeHtml);
}

/** Each place's name as the app lists it (placeTitle for a non-bus place). */
function townPlaceName(place) {
  return place.name || place.categoryLabel || "Local place";
}

/**
 * The places of one town category with their distance from the town centre, nearest first (ties by name so the
 * order is stable). `places` is every map place (loadPlaces); the rule is js/towns.js townCategoryPlaces.
 */
function townCategoryEntries(town, category, towns, places, rules) {
  return townCategoryPlaces(places, towns, town.slug, category.filterKeys, rules.placeLabelFilterKey)
    .map((place) => ({
      place,
      metres: SHARED_RULES.distanceMetres(town.centre.lat, town.centre.lon, Number(place.latitude), Number(place.longitude)),
    }))
    .filter(({ metres }) => Number.isFinite(metres))
    .sort((a, b) => a.metres - b.metres || townPlaceName(a.place).localeCompare(townPlaceName(b.place)));
}

/** Town pages share app.html's og:image (the app icon): this adds the alt text spec-marketing section 10 requires beside it. */
function withOgImageAlt(html) {
  return replaceOnce(html, APP_OG_IMAGE, `${APP_OG_IMAGE}\n  <meta property="og:image:alt" content="${escapeHtml(TOWN_OG_IMAGE_ALT)}">`, "og:image");
}

/** One town category page. `context` is { town, category, links, entries, rules, businessesById }. */
function renderTownCategoryPage(appHtml, context) {
  const { town, category, links, entries, rules, businessesById = new Map(), nearby = false, totalCount = null } = context;
  const count = totalCount == null ? entries.length : totalCount;
  const canonical = nearby ? `${SITE_ORIGIN}/${TOWN_CATEGORY_DIR_NAME}/${town.slug}/nearby/` : `${SITE_ORIGIN}${townCategoryPathFor(town.slug, category)}`;
  const heading = townCategoryHeading(category, town);
  const countLine = townCategoryCountLine(category, count, town);
  // The page title keeps to 60 characters: "history sites" stands for "historic places and plaques" in it.
  const titleTag = nearby ? `Places in ${town.name} | ${SITE_NAME}` : `${count} ${count === 1 ? category.titleSingular || category.singular : category.titleNoun || category.noun} in ${town.name} | ${SITE_NAME}`;
  const description = nearby
    ? `Places in ${town.name} near Epping Forest: pubs, cafes, shops, history and more, nearest the centre first, with distances from the centre.`
    : `${count} ${count === 1 ? category.singular : category.noun} in ${town.name} near Epping Forest, nearest the centre first, with distances from the centre.`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: heading,
    description,
    url: canonical,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
    about: { "@type": "Place", name: town.name, geo: { "@type": "GeoCoordinates", latitude: town.centre.lat, longitude: town.centre.lon } },
    // The list names what the page lists: a capped Nearby page lists its nearest places, not the town's whole count.
    mainEntity: { "@type": "ItemList", numberOfItems: entries.length },
  };

  const origin = { latitude: town.centre.lat, longitude: town.centre.lon };
  const cards = entries.map(({ place, metres }) => {
    const business = businessesById.get(place.id) || (place.aliasIds || []).map((id) => businessesById.get(id)).find(Boolean);
    return nearestItemCardHtml(
      business && business.slug ? entryPagePath(business) : "",
      rules.filterKindEmoji(rules.placeLabelFilterKey(place)),
      townPlaceName(place),
      metres,
      {
        rules, typeLabel: nearby ? (subfilterByKey(rules, rules.placeLabelFilterKey(place))?.label || category.label) : "",
        latitude: Number(place.latitude), longitude: Number(place.longitude), origin,
      }
    );
  });
  // No card is open (js/app.js nearbyRailGroup): the sub-filter chips sit right under the rail.
  const rail = staticFilterRailOnlyHtml(rules, { activeKeys: category.filterKeys });
  // A capped page says so, with the way to the rest: the pages for each category list every place in it.
  const cappedNote = count > entries.length
    ? `<p class="nearby-category-capped">Showing the nearest ${entries.length} of ${count} places. <a href="/places/${escapeHtml(town.slug)}/">See ${escapeHtml(town.name)} by category</a>, or open the app for the full list.</p>`
    : "";
  const seoContent = townTabsHtml(town) + rail + cappedNote +
    `<section class="nearby-category-results" aria-label="${escapeHtml(townCategoryResultsHeading(category))}">${nearestListHtml(cards)}</section>`;

  let html = appHtml;
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(html, APP_DESCRIPTION_META, `<meta name="description" content="${escapeHtml(description)}">`, "meta description");
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(html, APP_OG_TITLE, `<meta property="og:title" content="${escapeHtml(heading)}">`, "og:title");
  html = replaceOnce(html, APP_OG_DESCRIPTION, `<meta property="og:description" content="${escapeHtml(description)}">`, "og:description");
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  html = withOgImageAlt(html);
  // With no card open the booted rail starts folded to its slim bar unless the reader unfolded it, as on bare /nearby.
  html = replaceOnce(html, "</head>", `  <script type="application/ld+json">${jsonLdText(jsonLd)}</script>\n  ${RAIL_START_FOLDED_SCRIPT}\n</head>`, "</head>");
  html = replaceOnce(html, APP_EMPTY_STATE, seoContent, "initial inspector empty-state paragraph");
  html = inspectorHeadingHtml(html, rules, heading, countLine, heading);
  if (!nearby) html = replaceOnce(html, rules.appIconHtml("epping-forest-sign", "app-icon title-icon title-sign"), rules.appIconHtml(rules.townButtonIconName(town.signpost) || town.icon || "nearby", "app-icon title-icon title-sign"), "town category header icon");
  // The breadcrumb is the first thing in the panel header, above the heading (the live app puts it in the same place).
  html = replaceOnce(html, APP_INSPECTOR_TITLE_SECTION, `${crumbSection(heading)}${townCrumbHtml(town, rules)}`, "inspector title section");
  html = customizeConsentBannerText(html, `Enable location to see how far each is from you and get walking directions`);
  return titleAsH1(html);
}

/**
 * Writes places/<town>/<category>/index.html for exactly the (town, category) pairs with at least one place. Never
 * touches places/<town>/index.html (the town page generator's) or removes anything. Returns [{ town, category,
 * count }] in file order.
 */
function generateTownCategoryPages(siteRoot = path.join(__dirname, "..")) {
  const { loadPlaces } = require("./report/map-inventory.js");
  const { loadPageIndex } = require("./generate-business-pages.js");
  const rules = loadAppRules();
  const towns = loadTowns(siteRoot);
  const places = loadPlaces(rules, siteRoot);
  const categories = townCategories(rules);
  const appHtml = fs.readFileSync(path.join(siteRoot, APP_HTML_NAME), "utf8");
  const businessesById = new Map();
  for (const entry of loadPageIndex()) businessesById.set(entry.id, entry);
  const written = [];
  for (const town of towns) {
    const perCategory = categories.map((category) => ({ category, entries: townCategoryEntries(town, category, towns, places, rules) }));
    const links = perCategory
      .filter(({ entries }) => entries.length > 0)
      .map(({ category, entries }) => ({ category, count: entries.length, href: townCategoryPathFor(town.slug, category) }));
    for (const { category, entries } of perCategory) {
      if (!entries.length) continue;
      const dir = path.join(siteRoot, TOWN_CATEGORY_DIR_NAME, town.slug, category.slug);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "index.html"), renderTownCategoryPage(appHtml, { town, category, links, entries, rules, businessesById }), "utf8");
      written.push({ town, category, count: entries.length });
    }
  }
  return written;
}

/** The pseudo-category the town's Nearby page lists: every place in the town, whatever it is. */
function townNearbyCategory(rules) {
  return { slug: "nearby", label: "Places", singular: "place", noun: "places", filterKeys: allFilterKeys(rules) };
}

/** The most places a town's Nearby page lists (the nearest to the centre), so a big town's page stays light. */
const TOWN_NEARBY_LIMIT = 60;

/**
 * Writes places/<town>/nearby/index.html for every town: the town page's Nearby tab as a real page (town heading, the tab strip
 * with Nearby current, the places nearest the centre first without addresses), so the tab is never the bare app shell.
 * Returns [{ town, count }].
 */
function generateTownNearbyPages(siteRoot = path.join(__dirname, "..")) {
  const { loadPlaces } = require("./report/map-inventory.js");
  const { loadPageIndex } = require("./generate-business-pages.js");
  const rules = loadAppRules();
  const towns = loadTowns(siteRoot);
  const places = loadPlaces(rules, siteRoot);
  const category = townNearbyCategory(rules);
  const appHtml = fs.readFileSync(path.join(siteRoot, APP_HTML_NAME), "utf8");
  const businessesById = new Map();
  for (const entry of loadPageIndex()) businessesById.set(entry.id, entry);
  return towns.map((town) => {
    const all = townCategoryEntries(town, category, towns, places, rules);
    const entries = all.slice(0, TOWN_NEARBY_LIMIT);
    const dir = path.join(siteRoot, TOWN_CATEGORY_DIR_NAME, town.slug, "nearby");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), renderTownCategoryPage(appHtml, { town, category, links: [], entries, rules, businessesById, nearby: true, totalCount: all.length }), "utf8");
    return { town, count: all.length };
  });
}

/** JSON for an inline ld+json block: a `<` is written as \u003c so data can never close the script early. */
function jsonLdText(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/**
 * Walks are a beta feature, so no public page lists them: /places/<town>/walks/ is answered by the app (it shows the town page
 * without the beta). This removes any walks page an earlier build wrote; it writes none.
 */
function removeStaleTownWalksPages(siteRoot = path.join(__dirname, "..")) {
  for (const town of loadTowns(siteRoot)) {
    fs.rmSync(path.join(siteRoot, TOWN_CATEGORY_DIR_NAME, town.slug, "walks"), { recursive: true, force: true });
  }
}

// --- Town hub pages: /places/<town>/ -------------------------------------------------------------------------
// The app page itself under the town's address. The static content is for search engines and the moment before boot:
// the town's About tab (a count per category as in-app links, its story when it has a sourced one) and links to the other
// towns. The live app replaces all of it at boot with the town panel. Every link stays inside the app; none leads to a
// separate page.

/** Marks a town hub or walks page so the booted app keeps its content until the town sheet can render (js/inspector.js). */
function markServerRenderedTown(html, town) {
  return replaceOnce(html, '<div id="inspectorBody" class="inspector-body">', `<div id="inspectorBody" class="inspector-body" data-server-rendered-town="${escapeHtml(town.slug)}">`, "inspector body marker");
}

/** The town pages' one h1 is the panel title the live app keeps in place (css/inspector.css styles #inspectorTitle by id too). */
function titleAsH1(html) {
  const pattern = /<h2 id="inspectorTitle">([^]*?)<\/h2>/g;
  if ((html.match(pattern) || []).length !== 1) throw new Error("[generate-find-pages] expected exactly one inspector title to make the page's h1");
  return html.replace(pattern, (_match, text) => `<h1 id="inspectorTitle">${text}</h1>`);
}

/** A meta description of at most 160 characters that ends on a whole sentence: `full` when it fits, else the shorter `fallback`. */
function fitDescription(full, fallback) {
  const text = full.length <= 160 ? full : fallback;
  if (text.length > 160) throw new Error(`[generate-find-pages] description over 160 characters: ${text}`);
  return text;
}

/** One town hub page. `context` is { town, links, walks, allTowns, rules }; walks are already public. */
function renderTownHubPage(appHtml, context) {
  const { town, links, walks, allTowns, rules } = context;
  const canonical = `${SITE_ORIGIN}${townPagePathFor(town.slug)}`;
  const counts = links.map(({ category, count }) => `${count} ${count === 1 ? category.singular : category.noun}`);
  const walkText = `${walks.length} ${walks.length === 1 ? "walk" : "walks"}`;
  const heading = town.name;
  // The static page and the app's About tab show places, the town's story and its neighbours: no transport (that claim is not made); every town has a royal fact, so "history" is true.
  const titleTag = `${town.name}: places and history | ${SITE_NAME}`;
  const list = counts.length ? counts.join(", ") : "the map";
  // The town's own counts, as many as fit in 160 characters: a town with many categories (Buckhurst Hill, Leytonstone) names the first few and "more" rather than falling back to wording every town shares.
  const walkSuffix = walks.length ? `, ${walkText} starting here` : "";
  let description = `${town.name} near Epping Forest: ${list}${walkSuffix}, and a way on to each category and neighbouring place.`;
  for (let shown = counts.length - 1; description.length > 160 && shown >= 1; shown--) {
    description = `${town.name} near Epping Forest: ${counts.slice(0, shown).join(", ")} and more, with its history and neighbouring places.`;
  }
  description = fitDescription(description, `${town.name} near Epping Forest: places, history and neighbouring places.`);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: titleTag,
    description,
    url: canonical,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
    about: { "@type": "Place", name: town.name, geo: { "@type": "GeoCoordinates", latitude: town.centre.lat, longitude: town.centre.lon } },
  };
  // The page is what the booted app shows for the About tab (the same markup), so the handoff changes nothing on screen. The
  // beta's Walks tab and walk count are live-only. The category counts are the facts line; each category page is one tap on
  // from Nearby, which the sitemap and the Nearby page list too.
  const iconFor = (key) => {
    for (const group of rules.FILTER_GROUPS) {
      if (group.key === key) return group.icon;
      const sub = (group.subfilters || []).find((s) => s.key === key);
      if (sub) return sub.icon;
    }
    return "";
  };
  const stats = townStatEntries(town, links.map(({ category, count }) => ({ def: category, count, iconHtml: iconFor(category.key) ? rules.appIconHtml(iconFor(category.key)) : "" })));
  const seoContent = townTabsMarkup(town, "places", escapeHtml, { walks: false }) + townAboutMarkup(town, counts, 0, escapeHtml, (name, className) => rules.appIconHtml(name, className), { headingLevel: 2, stats, neighbours: townNeighbours(town, allTowns).map((other) => ({ slug: other.slug, name: other.name, signpost: other.signpost, tagline: townTagline(other) })) });

  let html = appHtml;
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(html, APP_DESCRIPTION_META, `<meta name="description" content="${escapeHtml(description)}">`, "meta description");
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(html, APP_OG_TITLE, `<meta property="og:title" content="${escapeHtml(titleTag)}">`, "og:title");
  html = replaceOnce(html, APP_OG_DESCRIPTION, `<meta property="og:description" content="${escapeHtml(description)}">`, "og:description");
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  html = withOgImageAlt(html);
  html = replaceOnce(html, "</head>", `  <script type="application/ld+json">${jsonLdText(jsonLd)}</script>\n  ${RAIL_START_FOLDED_SCRIPT}\n</head>`, "</head>");
  html = replaceOnce(html, APP_EMPTY_STATE, seoContent, "initial inspector empty-state paragraph");
  // The line under the name is the live town sheet's: the town's one-line tagline (the way out to the towns map is at the foot of the About tab).
  html = inspectorHeadingHtml(html, rules, heading, "", heading, townSheetLineMarkup(town, escapeHtml));
  // ...and the town sheet's header as the live app draws it (js/app.js townSheetIconHtml / townSheetTitleHtml, js/inspector.js): the
  // town's own icon, its name set like the live name button (a plain span here, with no script to open the picker) and the line's
  // class, so the header is the same height before and after boot.
  html = replaceOnce(html, rules.appIconHtml("epping-forest-sign", "app-icon title-icon title-sign"), `<span class="town-sheet-icon" aria-hidden="true">${rules.appIconHtml(rules.townButtonIconName(town.signpost) || town.icon || "nearby", "app-icon title-icon")}</span>`, "town sheet icon");
  html = replaceOnce(html, `<h2 id="inspectorTitle">${escapeHtml(heading)}</h2>`, `<h2 id="inspectorTitle"><span class="town-sheet-name">${escapeHtml(heading)}</span></h2>`, "town sheet name");
  html = replaceOnce(html, '<p id="inspectorType" class="type">', '<p id="inspectorType" class="type town-sheet-line">', "town sheet line class");
  // The town page's back pill to the whole forest, in the header's top-right corner as the live app draws it (syncTownCrumb).
  html = replaceOnce(html, APP_INSPECTOR_TITLE_SECTION, `${crumbSection(heading)}${forestCrumbMarkup()}`, "town page forest crumb");
  html = customizeConsentBannerText(html, `Enable location to see how far each place is from you`);
  return titleAsH1(markServerRenderedTown(html, town));
}

/** Writes places/<town>/index.html for every town. Returns the slugs written. */
function generateTownHubPages(siteRoot = path.join(__dirname, "..")) {
  const { loadPlaces } = require("./report/map-inventory.js");
  const rules = loadAppRules();
  const towns = loadTowns(siteRoot);
  const places = loadPlaces(rules, siteRoot);
  const grouped = placesByTown(towns, places, (place) => rules.placeLabelFilterKey(place));
  const categories = townCategories(rules);
  const appHtml = fs.readFileSync(path.join(siteRoot, APP_HTML_NAME), "utf8");
  return towns.map((town) => {
    const dir = path.join(siteRoot, TOWN_CATEGORY_DIR_NAME, town.slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), renderTownHubPage(appHtml, {
      town, rules,
      links: townCategoryLinks(town.slug, grouped[town.slug], categories),
      walks: [], // walks are a beta feature: the public town page names none
      allTowns: towns,
    }), "utf8");
    return town.slug;
  });
}

// --- The towns page: /places/ ---------------------------------------------------------------------------------
// Every town as a link (its sign-post icon beside the name). The booted app opens the towns map on it (js/app.js,
// openTownsPageMap); without script this list is the page.

/** The /places/ page: the app page itself with the list of towns. `context` is { towns, rules }. */
function renderTownsIndexPage(appHtml, context) {
  const { towns, rules } = context;
  const canonical = `${SITE_ORIGIN}/${TOWN_CATEGORY_DIR_NAME}/`;
  const titleTag = `Places around Epping Forest | ${SITE_NAME}`;
  const description = fitDescription(`${towns.length} places around Epping Forest: ${towns.map((town) => town.name).join(", ")}. Pick one to see its places and history.`, `${towns.length} places around Epping Forest. Pick one to see its places and history.`);
  const jsonLd = { "@context": "https://schema.org", "@type": "CollectionPage", name: titleTag, description, url: canonical, isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` } };
  const list = `<nav class="towns-index" aria-labelledby="townsIndexHeading"><h2 id="townsIndexHeading">Pick a place</h2><ul class="towns-index-list">${towns.map((town) =>
    `<li><a class="town-link" href="${escapeHtml(townPagePathFor(town.slug))}">${town.signpost ? `<span class="town-link-icon" aria-hidden="true">${rules.appIconHtml(town.signpost).replace("<img ", '<img width="28" height="28" ')}</span>` : ""}<span>${escapeHtml(town.name)}</span></a></li>`).join("")}</ul></nav>`;
  let html = appHtml;
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(html, APP_DESCRIPTION_META, `<meta name="description" content="${escapeHtml(description)}">`, "meta description");
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(html, APP_OG_TITLE, `<meta property="og:title" content="${escapeHtml(titleTag)}">`, "og:title");
  html = replaceOnce(html, APP_OG_DESCRIPTION, `<meta property="og:description" content="${escapeHtml(description)}">`, "og:description");
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  html = withOgImageAlt(html);
  html = replaceOnce(html, "</head>", `  <script type="application/ld+json">${jsonLdText(jsonLd)}</script>\n  ${RAIL_START_FOLDED_SCRIPT}\n</head>`, "</head>");
  html = replaceOnce(html, APP_EMPTY_STATE, list, "initial inspector empty-state paragraph");
  html = forestHeadingHtml(html, rules, "Places");
  return titleAsH1(html);
}

/** Writes places/index.html. Returns the number of towns listed. */
function generateTownsIndexPage(siteRoot = path.join(__dirname, "..")) {
  const rules = loadAppRules();
  const towns = loadTowns(siteRoot);
  const appHtml = fs.readFileSync(path.join(siteRoot, APP_HTML_NAME), "utf8");
  fs.mkdirSync(path.join(siteRoot, TOWN_CATEGORY_DIR_NAME), { recursive: true });
  fs.writeFileSync(path.join(siteRoot, TOWN_CATEGORY_DIR_NAME, "index.html"), renderTownsIndexPage(appHtml, { towns, rules }), "utf8");
  return towns.length;
}

// --- Walk pages: /walks/<id>/ -----------------------------------------------------------------------------------
// The app page itself with one walk as static markup (like /places/<slug>/): what a refresh, a shared link or a crawler gets.
// The booted app takes over and draws the walk screen for beta visitors. Public pages carry no coins (publicWalk).

const WALK_DIR_NAME = "walks";
const WALK_TRAILS_FILE = "data/walks-trails.json";

/** A walk can have a page only with a title, a start name and at least one stop. */
function walkHasPage(walk) {
  return Boolean(walk && typeof walk.id === "string" && /^[a-z0-9-]+$/.test(walk.id) && walk.title
    && walk.start && typeof walk.start.name === "string" && walk.start.name.trim()
    && Array.isArray(walk.stops) && walk.stops.length > 0);
}

/**
 * Walks whose title still says "verify before publishing" are placeholders, not publishable: they get no page.
 * Reuse terms for the walks in data/walks-trails.json are unconfirmed (data/README.md, "link and credit only").
 */
function isUnpublishableWalk(walk) {
  return /verify before publishing/i.test(String(walk && walk.title));
}

/** The robots meta every trail page carries until the publishers confirm reuse terms (data/README.md). */
const TRAIL_ROBOTS_META = '<meta name="robots" content="noindex, follow">';
const ROBOTS_META = /<meta\s+name="robots"[^>]*>/i;

/**
 * Every walk (data/walks.json, then the trails in data/walks-trails.json) split into the ones that get a page and the ids
 * skipped. Returns { pages: [{ walk, town, trail }], skipped: [id] }; `trail` is true for a walk from data/walks-trails.json; the walks are already public (no coins).
 */
function collectWalkPages(siteRoot = path.join(__dirname, ".."), { trailsFile = path.join(siteRoot, WALK_TRAILS_FILE) } = {}) {
  const towns = loadTowns(siteRoot);
  const trails = fs.existsSync(trailsFile) ? JSON.parse(fs.readFileSync(trailsFile, "utf8")).walks || [] : [];
  const seen = new Set();
  const pages = [];
  const skipped = [];
  const mainWalks = loadWalks(siteRoot);
  const mainIds = new Set(mainWalks.map((walk) => walk && walk.id));
  for (const raw of [...mainWalks, ...trails]) {
    if (!raw || seen.has(raw.id)) continue;
    seen.add(raw.id);
    const walk = publicWalk(raw);
    const town = towns.find((candidate) => candidate.slug === walk.town);
    if (!walkHasPage(walk) || !town || isUnpublishableWalk(walk)) { skipped.push(raw.id); continue; }
    pages.push({ walk, town, trail: !mainIds.has(raw.id) });
  }
  return { pages, skipped };
}

function walkFacts(walk) {
  const { walkDistanceKm, routePieces, walkingMetresPerMinute } = require("./lib/walks.js");
  const km = Number.isFinite(walk.km) && walk.km > 0 ? walk.km : routePieces(walk.route, walk.routeGaps).reduce((sum, piece) => sum + walkDistanceKm(piece), 0);
  const kmText = km > 0 ? `${Math.round(km * 10) / 10} km` : "";
  const duration = walk.durationText || (km > 0 ? `About ${Math.max(1, Math.round((km * 1000) / walkingMetresPerMinute()))} min` : "");
  return { kmText, duration };
}

/** One walk's page. `context` is { walk, town, rules }; `walk` is already public. */
function renderWalkPage(appHtml, context) {
  const { walk, town, rules, trail } = context;
  const canonical = `${SITE_ORIGIN}/${WALK_DIR_NAME}/${walk.id}/`;
  const { kmText, duration } = walkFacts(walk);
  const titleTag = `${walk.title}: a walk near ${town.name} | ${SITE_NAME}`;
  const facts = [kmText, duration, walk.difficulty].filter(Boolean);
  const description = fitDescription(`${walk.title}, a walk starting at ${walk.start.name}${facts.length ? ` (${facts.join(", ")})` : ""}.`, `${walk.title}, a walk near ${town.name} in Epping Forest.`);
  const isTrail = walk.stops.length === 1;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "TouristTrip",
    name: walk.title,
    description,
    url: canonical,
    touristType: "Walkers",
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
    itinerary: { "@type": "ItemList", itemListElement: walk.stops.map((stop, index) => ({ "@type": "ListItem", position: index + 1, name: stop.name })) },
  };
  const factRows = [["Distance", kmText], ["Time", duration], ["Difficulty", walk.difficulty], ["Starts at", walk.start.name]]
    .filter(([, value]) => value).map(([label, value]) => `<li><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</li>`).join("");
  const stops = isTrail ? "" : `<h2 id="walkStopsHeading">Stops</h2><ol class="walk-static-stops">${walk.stops.map((stop) => `<li>${escapeHtml(stop.name)}</li>`).join("")}</ol>`;
  const note = walk.terrain || walk.note || "";
  const seoContent = `<section class="walk-static" aria-labelledby="inspectorTitle">${note ? `<p>${escapeHtml(note)}</p>` : ""}<ul class="walk-static-facts">${factRows}</ul>${stops}`
    + `<p><a href="/${TOWN_CATEGORY_DIR_NAME}/${escapeHtml(town.slug)}/">More about ${escapeHtml(town.name)}</a></p>`
    + `<noscript><p>This walk opens in the app, with its map and directions, when JavaScript is on.</p></noscript></section>`;

  let html = appHtml;
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(html, APP_DESCRIPTION_META, `<meta name="description" content="${escapeHtml(description)}">`, "meta description");
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(html, APP_OG_TITLE, `<meta property="og:title" content="${escapeHtml(titleTag)}">`, "og:title");
  html = replaceOnce(html, APP_OG_DESCRIPTION, `<meta property="og:description" content="${escapeHtml(description)}">`, "og:description");
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  if (trail) html = ROBOTS_META.test(html) ? html.replace(ROBOTS_META, TRAIL_ROBOTS_META) : replaceOnce(html, "</head>", `  ${TRAIL_ROBOTS_META}\n</head>`, "</head>");
  html = replaceOnce(html, "</head>", `  <script type="application/ld+json">${jsonLdText(jsonLd)}</script>\n  ${RAIL_START_FOLDED_SCRIPT}\n</head>`, "</head>");
  html = replaceOnce(html, APP_EMPTY_STATE, seoContent, "initial inspector empty-state paragraph");
  html = inspectorHeadingHtml(html, rules, walk.title, `Starts at ${walk.start.name}`, walk.title);
  html = customizeConsentBannerText(html, `Enable location to see how far you are from this walk`);
  return titleAsH1(html);
}

/** Writes walks/<id>/index.html for every walk that can have one. Returns { written: [id], skipped: [id] }. */
function generateWalkPages(siteRoot = path.join(__dirname, "..")) {
  const rules = loadAppRules();
  const appHtml = fs.readFileSync(path.join(siteRoot, APP_HTML_NAME), "utf8");
  const { pages, skipped } = collectWalkPages(siteRoot);
  fs.rmSync(path.join(siteRoot, WALK_DIR_NAME), { recursive: true, force: true });
  for (const { walk, town, trail } of pages) {
    const dir = path.join(siteRoot, WALK_DIR_NAME, walk.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), renderWalkPage(appHtml, { walk, town, rules, trail }), "utf8");
  }
  return { written: pages.map(({ walk }) => walk.id), skipped };
}

/** The public paths of every indexable generated walk page on disk (/walks/<id>/), for the sitemap; noindex trail pages are left out. */
function listWalkPagePaths(siteRoot) {
  const base = path.join(siteRoot, WALK_DIR_NAME);
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(base, entry.name, "index.html")))
    .filter((entry) => !/<meta\s+name="robots"[^>]*noindex/i.test(fs.readFileSync(path.join(base, entry.name, "index.html"), "utf8")))
    .map((entry) => `/${WALK_DIR_NAME}/${entry.name}/`).sort();
}

/**
 * The public paths of every generated town page on disk: /places/<slug>/ and /places/<slug>/<category>/. The sitemap
 * lists exactly these, so a page is listed if and only if its file exists.
 */
function listTownPagePaths(siteRoot) {
  const base = path.join(siteRoot, TOWN_CATEGORY_DIR_NAME);
  if (!fs.existsSync(base)) return [];
  const paths = fs.existsSync(path.join(base, "index.html")) ? [`/${TOWN_CATEGORY_DIR_NAME}/`] : [];
  const dirs = (dir) => fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  for (const town of dirs(base)) {
    if (!fs.existsSync(path.join(base, town, "index.html"))) continue;
    paths.push(`/${TOWN_CATEGORY_DIR_NAME}/${town}/`);
    for (const category of dirs(path.join(base, town))) {
      const file = path.join(base, town, category, "index.html");
      if (fs.existsSync(file)) paths.push(`/${TOWN_CATEGORY_DIR_NAME}/${town}/${category}/`);
    }
  }
  return paths;
}

function generate(siteRoot = path.join(__dirname, ".."), inventory = buildInventory(siteRoot)) {
  const rules = loadAppRules();
  const pages = collectPages(rules, inventory);
  const appHtml = fs.readFileSync(path.join(siteRoot, APP_HTML_NAME), "utf8");
  const categoryDir = path.join(siteRoot, CATEGORY_DIR_NAME);
  fs.mkdirSync(categoryDir, { recursive: true });
  // Loaded once up front, not per page: both read a dataset no other part of this generator
  // touches (the tree chunks in particular are the largest files in the whole build, and only
  // change if the source register does -- deterministic from DEFAULT_LOCATION otherwise, so this
  // cost is paid once per build, not per request), and only the trees/ponds_streams/nature pages
  // (renderPage's own natureFilterKeys) ever use either.
  const enrichment = { waterFeatures: loadWaterFeatures(rules, siteRoot), trees: loadTrees(siteRoot), rules };
  for (const page of pages) {
    const pageDir = path.join(categoryDir, page.slug);
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(path.join(pageDir, "index.html"), renderPage(page, appHtml, enrichment), "utf8");
  }

  const eventsDir = path.join(categoryDir, "events");
  fs.mkdirSync(eventsDir, { recursive: true });
  fs.writeFileSync(path.join(eventsDir, "index.html"), renderEventsPage(appHtml, loadEvents(siteRoot), rules), "utf8");

  const cowsDir = path.join(categoryDir, "cows");
  fs.mkdirSync(cowsDir, { recursive: true });
  fs.writeFileSync(path.join(cowsDir, "index.html"), renderCowsPage(appHtml, rules), "utf8");

  fs.writeFileSync(path.join(siteRoot, NEARBY_INDEX_FILE_NAME), renderNearbyIndexPage(appHtml, enrichment), "utf8");

  return pages;
}

/** Slugs of already-generated category pages, for generate-sitemap.js to list -- mirrors
 * generate-reports-index.js's listReportFiles rather than re-deriving the page set. */
function listFindSlugs(siteRoot) {
  const categoryDir = path.join(siteRoot, CATEGORY_DIR_NAME);
  if (!fs.existsSync(categoryDir)) return [];
  return fs
    .readdirSync(categoryDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => fs.existsSync(path.join(categoryDir, entry.name, "index.html")))
    .map((entry) => entry.name)
    .sort();
}

module.exports = {
  collectPages,
  renderPage,
  renderEventsPage,
  renderCowsPage,
  renderNearbyIndexPage,
  generate,
  generateTownCategoryPages,
  removeStaleTownWalksPages,
  generateTownNearbyPages,
  generateTownHubPages,
  generateTownsIndexPage,
  renderTownsIndexPage,
  renderTownHubPage,
  listTownPagePaths,
  renderWalkPage,
  collectWalkPages,
  generateWalkPages,
  listWalkPagePaths,
  jsonLdText,
  renderTownCategoryPage,
  townCategoryEntries,
  townTabsHtml,
  townCrumbHtml,
  listFindSlugs,
  slugFor,
  buildTitleIndex,
  loadWaterFeatures,
  loadTrees,
  natureNearestListHtml,
  nearestWithinWalkingRadius,
  CATEGORY_DIR_NAME,
  NEARBY_INDEX_FILTERS,
};

if (require.main === module) {
  const pages = generate();
  console.log(`[generate-find-pages] wrote ${pages.length} category page(s) under nearby/.`);
  const townPages = generateTownCategoryPages();
  console.log(`[generate-find-pages] wrote ${townPages.length} town category page(s) under places/.`);
  const nearbyPages = generateTownNearbyPages();
  console.log(`[generate-find-pages] wrote ${nearbyPages.length} town nearby page(s) under places/.`);
  removeStaleTownWalksPages();
  const hubPages = generateTownHubPages();
  console.log(`[generate-find-pages] wrote ${hubPages.length} town hub page(s) under places/.`);
  const walkPages = generateWalkPages();
  console.log(`[generate-find-pages] wrote ${walkPages.written.length} walk page(s) under walks/; skipped ${walkPages.skipped.length} with no stops or start name.`);
  console.log(`[generate-find-pages] wrote the towns page listing ${generateTownsIndexPage()} towns.`);
}
