/**
 * The icon catalogue behind the Icons section of /design-system/ (see spec/spec-icons.md "Icon inventory" and
 * spec/spec.md "Design system page"). Hand-maintained: it holds what code cannot tell us (which group an icon belongs to,
 * what it is for, where a user meets it) plus the markup of every inline SVG and the emoji used as icons.
 * design-system/icon-inventory.json is generated from it by scripts/generate-icon-inventory.js (file sizes, usage in code).
 * test/icon-inventory.test.js fails when an icon file, an inline <svg> or an emoji-as-icon is not accounted for here.
 *
 * Works as a browser global (IconCatalogue) and via require() in node.
 */
(function (root, factory) {
  const catalogue = factory();
  if (typeof module === "object" && module.exports) module.exports = catalogue;
  else root.IconCatalogue = catalogue;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Groups, in the order the page shows them. `dynamicNeedles` are patterns (regex source) for code that builds file names at
  // run time, so a plain name match cannot see the use: a source file that matches is listed for icons with no direct match.
  const groups = [
    {
      id: "navigation", title: "Navigation and header",
      purpose: "The icons that frame every screen: the bottom bar, the Back button and the panel header pictures.",
      whereUsed: "The bottom navigation bar and Back button (app.html), and the 84px picture in the title band of Search, Settings, Community, Nearby and Places panels (the panel header, js/app.js, js/inspector.js, js/map-search.js).",
    },
    {
      id: "categories", title: "Place categories and filters",
      purpose: "One picture per kind of place or story, shared by every list, filter and map pin of that kind.",
      whereUsed: "The Nearby category rail and its chips, the Filters screen, Places and town category pages, place and nearby tiles, the panel header of a place, the map pins (js/renderer.js) and the static find pages (scripts/generate-find-pages.js). Chosen by category key in js/categories.js (appIconHtml, placeIconSlug, filterKindIconSlug). A place that is a painted landmark of the 3D Places map shows its own painting instead (placePainting; data/icons/places, see \"Painted places\" in spec/spec-icons.md).",
    },
    {
      id: "landmarks", title: "Map pins and landmarks",
      purpose: "Pictures for the practical things on the map: benches, car parks, toilets, viewpoints and transport.",
      whereUsed: "Landmark and transport pins on the map (js/renderer.js), Nearby tiles and the panel header of a landmark, the Landmarks filter group, rail and bus stop pages. Chosen from OSM tags by js/app.js placeIconSlug and js/categories.js.",
    },
    {
      id: "trees", title: "Trees and species",
      purpose: "Tree pictures: the generic live and dead tree, and one picture per species that has its own art.",
      whereUsed: "Tree pins on the map, tree tiles and the tree page header, the tree guide (js/tree-guide.js), the Trees filter and the app logo mark. The species picture is picked by name tokens in js/categories.js (TREE_SPECIES_ICON_RULES).",
    },
    {
      id: "walks", title: "Walks",
      purpose: "Everything drawn for walks: the stat icons, difficulty, the themed walk art, the per-walk badge and the numbered stop plaques.",
      whereUsed: "Walk tiles and the walk page (js/walks.js): the stat chips (stops, distance, time), the difficulty mountain, the did-you-know fact, the icon sitting on the route preview, the walk badge shown when a walk is done, and the numbered plaques in the Stops along the way list. Walk art also heads Nearby walk groups.",
    },
    {
      id: "detail", title: "Location detail fields",
      purpose: "A restrained two-tone family for the practical facts on a selected place, tree, trail or station.",
      whereUsed: "The detail rows and note card on selected-location screens (js/inspector.js).",
    },
    {
      id: "status", title: "Status and rewards",
      purpose: "Done, loading, points coins, community badges and level coins: the pictures that say you did something.",
      whereUsed: "The tick on finished loading steps (css/loading.css) and completed items, the points coin beside every +N chip and in the points HUD (js/points-currency.js, js/points-hud.js), the level coin beside the rank name and the badge pictures in Community and the badge moment (js/community.js, js/badge-moment.js).",
    },
    {
      id: "towns", title: "Towns",
      purpose: "A landmark, a signpost, a post-less sign and a badge for each town, plus the Epping Forest sign.",
      whereUsed: "Town pages and their panel header, the Places list tiles, town category pages, neighbouring-place links and the town badges in Community. Names are built from the town slug (town-<slug>-sign, -sign-no-post, -badge), so the Used in list is the code that builds them.",
      dynamicNeedles: ["town-\\$\\{", "town-\" ?\\+", "-sign-no-post", "-sign\\b.*\\$\\{"],
    },
    {
      id: "monarchs", title: "Monarchs",
      purpose: "A portrait-style picture per monarch, used for the royal facts.",
      whereUsed: "The Monarch box on a town page, the history-by-era card on a tree page and the era badge on a place card. Looked up by the monarch's name as monarch-<name> (js/categories.js, js/inspector.js, js/towns.js).",
      dynamicNeedles: ["monarch-"],
    },
    {
      id: "brand", title: "Brand and app icons",
      purpose: "The icons that stand for the app itself: favicon, home-screen icons, the admin pair and the marketing site's artwork.",
      whereUsed: "The browser tab (favicon) and Add to Home Screen (apple-touch and PWA icons, manifest.webmanifest, app.html head), link previews (og:image), the admin pages (admin-favicon, admin-apple-touch-icon) and the marketing site (index.html, assets/home), which keeps its own copies and never loads the app's.",
    },
    {
      id: "ui-glyphs", title: "UI glyphs (inline SVG)",
      purpose: "Small line icons drawn as inline SVG so they take the text colour: chevrons, arrows, search, update, layers and the community glyph set.",
      whereUsed: "Buttons, rows and cards across the app: the rail chevron and chip tick on the filter rail, the external-link arrow on links, the Sources row, the search field, the update banner, the map-setup card and the Community panel's actions and badges. Share and map-pin actions use the blue walk icon family.",
    },
    {
      id: "emoji", title: "Emoji used as icons",
      purpose: "Text characters standing in for a picture, where no art exists yet or the surface is canvas or plain text.",
      whereUsed: "Map pins for places without art (js/renderer.js, js/app.js landmarkTypeEmoji), the map legend (app.html), walk stop checks, the walking-time line on a place, and close and clear buttons. A ratchet: the count may only go down (test/icon-inventory.test.js).",
    },
    {
      id: "source", title: "Source artwork",
      purpose: "Original drawings and prompts the shipped PNGs were made from. Not loaded by the app.",
      whereUsed: "Nowhere at run time. data/icons/src is kept for redrawing, refitting (scripts/refit-map-icons.js) and the audit (scripts/icon-audit.js).",
    },
  ];

  // File classification, first match wins. Tested against the repo-relative path of every image under data/icons (and extraFiles).
  const rules = [
    { group: "source", test: "^data/icons/src/" },
    { group: "monarchs", test: "^data/icons/monarchs/" },
    { group: "trees", test: "^data/icons/(trees/|tree\\.png$|tree-dead\\.png$|oak\\.png$)" },
    { group: "walks", test: "^data/icons/motion/walking-detail-sprite-v1\\.webp$" },
    { group: "walks", test: "^data/icons/(walk-badges/|walk-stops/|walk-stat-|walks-|walk-open-in-maps\\.png$|walk-share\\.png$|walk-start(?:-large)?\\.png$|difficulty-mountain\\.png$|did-you-know\\.png$|distance\\.png$|walking(?:-(?:small|large|far|detail))?\\.png$|boudica-hillforts\\.png$|pub-crawl\\.png$|royal-hunting-forest\\.png$|save-forest\\.png$|turpins-trail\\.png$)" },
    { group: "detail", test: "^data/icons/detail/" },
    { group: "status", test: "^data/icons/(badges/|coin/|community/warning-v1\\.png$|tick\\.png$|loading\\.png$)" },
    { group: "towns", test: "^data/icons/(town-|epping-forest-sign\\.png$)" },
    { group: "brand", test: "^data/icons/(favicon|apple-touch-icon|icon-\\d+|icon-maskable|admin-)|^assets/home/" },
    { group: "navigation", test: "^data/icons/(nearby|settings|feedback|home|filter|ui-search|ui-community|ui-settings-heritage)\\.png$" },
    { group: "landmarks", test: "^data/icons/(landmark-|pin\\.png$|gate\\.png$|compass\\.png$|road\\.png$|railway\\.png$|signal\\.png$|underground\\.png$|overground\\.png$|national-rail\\.png$|bus\\.png$)" },
    { group: "ui-glyphs", test: "^data/icons/external-link\\.png$" },
    // Explicit, not a catch-all: a new PNG that matches no rule fails test/icon-inventory.test.js until it is given a group here.
    { group: "categories", test: "^data/icons/(art|beer|blue-plaques|cafe|campsite|celebreties|church|cow|crown|education|event|film|food|ghost|historic|history|legends|literature|medicine|nature|plaques|politics|ponds|restaurant|science|shop|social-history|stories|theatre|waymarked|wwII)\\.png$" },
  ];

  // Explicit non-PNG motion atlas and separate marketing icons, listed for reference.
  const extraFiles = [
    "data/icons/motion/walking-detail-sprite-v1.webp",
    "assets/home/favicon.png", "assets/home/apple-touch-icon.png", "assets/home/logo.png",
    "assets/home/next-to-tree.png",
    "assets/home/register.png", "assets/home/review-place.png", "assets/home/two-people.png", "assets/home/ledger.svg", "assets/home/mail.svg",
  ];

  // Families collapse into one row (sizes and count): a regex over the repo path, a key built from the match and a display name.
  const families = [
    { test: "^data/icons/src/", key: "data/icons/src", name: "Source artwork (src/)", gallery: false },
    { test: "^data/icons/monarchs/", key: "data/icons/monarchs", name: "Monarchs", gallery: true },
    { test: "^data/icons/walk-badges/", key: "data/icons/walk-badges", name: "Walk badges", gallery: true },
    { test: "^data/icons/walk-stops/", key: "data/icons/walk-stops", name: "Walk stop plaques", gallery: true },
    { test: "^data/icons/badges/(.+)-\\d+\\.png$", key: "data/icons/badges/$1", name: "Badge $1", gallery: false },
    { test: "^data/icons/coin/levels/(.+)-\\d+\\.png$", key: "data/icons/coin/levels/$1", name: "Level coin $1", gallery: false },
    { test: "^data/icons/coin/(.+)-\\d+\\.png$", key: "data/icons/coin/$1", name: "Coin $1", gallery: false },
  ];

  // Extra search patterns (regex source) for a family or file whose code reference is not its file name.
  const needles = {
    "data/icons/badges/": ["COMMUNITY_BADGE_ART", "data/icons/badges"],
    "data/icons/coin/": ["imageFolder", "levelFolder", "data/icons/coin"],
    "data/icons/walk-stops/": ["data/icons/walk-stops"],
    "data/icons/walk-badges/": ["walk-badge-"],
    "data/icons/src/": [],
  };


  // ---- Inline SVG icons ----------------------------------------------------------------------------------------------
  // `wide: true` renders the sample at card width (not icon size).
  // `sample: true` marks a static sample of a drawing the app builds from data (exempt from the path drift check in the test).
  // `svgLiterals` (default 1) is how many `<svg` literals in `source` the entry accounts for; glyph sets that share one wrapper use 0.
  // `marker` is a string that must occur in `source`; `svg` is the markup rendered on the page (a static sample where the app builds it).
  const nav = "navigation";
  const glyph = "ui-glyphs";
  const lineAttrs = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  const inlineSvgs = [
    { id: "nav-back", name: "Back", group: nav, size: "22 x 22", source: "app.html", marker: '<polyline points="14 4 7 11 14 18"/>',
      where: "The Back button at the left of the bottom bar (#inspectorBack): returns from a place, tree, walk or town to the list it came from.",
      svg: '<svg viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="14 4 7 11 14 18"/></svg>' },
    { id: "nav-nearby", name: "Nearby (nav)", group: nav, size: "24 x 24", source: "app.html", marker: 'd="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"',
      where: "The Nearby button in the bottom bar (#nearbyToggle): places, trees and walks around you.",
      svg: `<svg viewBox="0 0 24 24" ${lineAttrs}><path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>` },
    { id: "nav-explore", name: "Explore (nav)", group: nav, size: "24 x 24", source: "app.html", marker: 'd="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z"',
      where: "The Explore tab in the bottom bar (#exploreToggle): opens the whole forest map.",
      svg: `<svg viewBox="0 0 24 24" ${lineAttrs}><path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z"/><path d="M9 3v15m6-12v15"/></svg>` },
    { id: "nav-search", name: "Find (nav)", group: nav, size: "24 x 24", source: "app.html", marker: 'id="tag-press"',
      where: "The Find tab in the bottom bar (#searchToggle): opens tree tag lookup and universal search.",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="m16.7 16.9 5.1 5.1" stroke="currentColor" stroke-width="2.8"/><circle cx="10.5" cy="10.5" r="8.2" fill="#edf3ea" stroke="currentColor" stroke-width="1.5"/><g transform="translate(2.6 2.65) scale(.66)"><defs><linearGradient id="catalogue-tag-press" x1=".04" y1="0" x2=".85" y2="1"><stop offset="0" stop-color="#dbe5e4"/><stop offset="0.48" stop-color="#adbdbc"/><stop offset="1" stop-color="#d9dfdb"/></linearGradient></defs><g transform="translate(12 12) rotate(-9) scale(.94) translate(-12 -12)"><path d="M1.7 5.3h2.1c.95 0 1.15 1.08 2.15 1.08S7.2 5.3 8.15 5.3h1.7c.95 0 1.18 1.08 2.15 1.08s1.2-1.08 2.15-1.08h1.7c.95 0 1.2 1.08 2.15 1.08s1.2-1.08 2.15-1.08h2.15v13.4h-2.15c-.95 0-1.2-1.08-2.15-1.08s-1.2 1.08-2.15 1.08h-1.7c-.95 0-1.2-1.08-2.15-1.08s-1.2 1.08-2.15 1.08h-1.7c-.95 0-1.2-1.08-2.15-1.08s-1.2 1.08-2.15 1.08H1.7Z" fill="url(#catalogue-tag-press)" stroke="#687b77" stroke-width=".85"/><path d="M2.6 6.8v10.4M3.2 6.5h.8M19.8 18.1h1.7" stroke="#f5f8f1" stroke-width=".55"/><circle cx="4.2" cy="12.2" r="1.13" fill="#a49176" stroke="#6d6e64" stroke-width=".32"/><path d="M3.8 11.8l.8-.2" stroke="#e2ceb0" stroke-width=".45"/><circle cx="19.8" cy="12.2" r="1.13" fill="#a49176" stroke="#6d6e64" stroke-width=".32"/><path d="M19.4 11.8l.8-.2" stroke="#e2ceb0" stroke-width=".45"/><g transform="translate(12 12) scale(.54) translate(-12 -12)"><path d="M6.4 10.1 8 8.8v6.1M10.1 10.2c0-1.9 3.35-1.9 3.35 0 0 1.1-2.15 2.9-3.35 4.7h3.4M15.1 8.8h3.1l-1.65 2.35c2.3-.2 2.35 3.75-.05 3.75-.65 0-1.2-.2-1.6-.6" stroke="#e6efeb" stroke-width="1.05" transform="translate(.25 .32)"/><path d="M6.4 10.1 8 8.8v6.1M10.1 10.2c0-1.9 3.35-1.9 3.35 0 0 1.1-2.15 2.9-3.35 4.7h3.4M15.1 8.8h3.1l-1.65 2.35c2.3-.2 2.35 3.75-.05 3.75-.65 0-1.2-.2-1.6-.6" stroke="#465b56" stroke-width=".9"/></g></g></g><path d="M4.7 7.7a6.5 6.5 0 0 1 3.8-3.2" stroke="#fffdfa" stroke-width=".9"/></svg>` },
    { id: "find-tag-plate", name: "Physical tree tag", group: glyph, size: "54 x 54", source: "js/map-search.js", marker: 'class="search-tag-plate"',
      where: "The pressed aluminium tag illustration beside the numeric lookup form on the empty Find panel.",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><defs><linearGradient id="catalogue-tag-metal" x1=".04" y1="0" x2=".85" y2="1"><stop offset="0" stop-color="#dbe5e4"/><stop offset=".48" stop-color="#adbdbc"/><stop offset="1" stop-color="#d9dfdb"/></linearGradient></defs><g transform="translate(12 12) rotate(-9) scale(.94) translate(-12 -12)"><path d="M1.7 5.3h2.1c.95 0 1.15 1.08 2.15 1.08S7.2 5.3 8.15 5.3h1.7c.95 0 1.18 1.08 2.15 1.08s1.2-1.08 2.15-1.08h1.7c.95 0 1.2 1.08 2.15 1.08s1.2-1.08 2.15-1.08h2.15v13.4h-2.15c-.95 0-1.2-1.08-2.15-1.08s-1.2 1.08-2.15 1.08h-1.7c-.95 0-1.2-1.08-2.15-1.08s-1.2 1.08-2.15 1.08h-1.7c-.95 0-1.2-1.08-2.15-1.08s-1.2 1.08-2.15 1.08H1.7Z" fill="url(#catalogue-tag-metal)" stroke="#687b77" stroke-width=".85"/><path d="M2.6 6.8v10.4M3.2 6.5h.8M19.8 18.1h1.7" stroke="#f5f8f1" stroke-width=".55"/><circle cx="4.2" cy="12.2" r="1.13" fill="#a49176" stroke="#6d6e64" stroke-width=".32"/><path d="M3.8 11.8l.8-.2" stroke="#e2ceb0" stroke-width=".45"/><circle cx="19.8" cy="12.2" r="1.13" fill="#a49176" stroke="#6d6e64" stroke-width=".32"/><path d="M19.4 11.8l.8-.2" stroke="#e2ceb0" stroke-width=".45"/><path d="M6.4 10.1 8 8.8v6.1M10.1 10.2c0-1.9 3.35-1.9 3.35 0 0 1.1-2.15 2.9-3.35 4.7h3.4M15.1 8.8h3.1l-1.65 2.35c2.3-.2 2.35 3.75-.05 3.75-.65 0-1.2-.2-1.6-.6" stroke="#e6efeb" stroke-width=".85" transform="translate(.17 .22)"/><path d="M6.4 10.1 8 8.8v6.1M10.1 10.2c0-1.9 3.35-1.9 3.35 0 0 1.1-2.15 2.9-3.35 4.7h3.4M15.1 8.8h3.1l-1.65 2.35c2.3-.2 2.35 3.75-.05 3.75-.65 0-1.2-.2-1.6-.6" stroke="#465b56" stroke-width=".75"/></g></svg>` },
    { id: "nav-settings", name: "Settings (nav)", group: nav, size: "24 x 24", source: "app.html", marker: '<circle cx="12" cy="12" r="3"/><path class="nav-fill" d="M19.4 15a1.65',
      where: "The Settings tab in the bottom bar (#settingsToggle): the cog that opens Settings.",
      svg: `<svg viewBox="0 0 24 24" ${lineAttrs}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>` },
    { id: "nav-community", name: "Community (nav)", group: nav, size: "24 x 24", source: "app.html", marker: 'd="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"',
      where: "The Community tab in the bottom bar (#reportToggle): two people, opens Community (checks, points, badges, sign in).",
      svg: `<svg viewBox="0 0 24 24" ${lineAttrs}><path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"/><circle cx="10" cy="8" r="3.5"/><path d="M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.7a3.5 3.5 0 0 1 0 6.6"/></svg>` },
    { id: "use-my-location", name: "Use my location", group: glyph, size: "24 x 24", source: "app.html", marker: '<circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>',
      where: "The crosshair on the Use my location chip (reset-nearby-anchor) that returns Nearby from a searched place to where you are.",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>' },
    { id: "town-user-arrow", name: "Towards you (town page)", group: glyph, size: "28 x 28", source: "app.html", marker: 'id="townUserArrow"',
      where: "The arrow at the edge of a town page's map that points towards you when you are outside the town (.town-user-arrow, #townUserArrow).",
      svg: '<svg viewBox="0 0 28 28" width="28" height="28" fill="currentColor" aria-hidden="true"><path d="M14 2.5 24.5 24.5 14 19.5 3.5 24.5Z"/></svg>' },
    { id: "map-north-compass", name: "Map north compass", group: glyph, size: "32 x 32", source: "app.html", marker: 'id="northButton"',
      where: "The map compass shows azimuth and locks north-up or resumes phone heading (#northButton).",
      svg: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" stroke-width="1" opacity="0.42"/><path d="M16 8 L22 17 L16 15 L10 17 Z" fill="var(--compass-north, #b9483d)"/><path d="M16 25 L10 16 L16 18 L22 16 Z" fill="currentColor" opacity="0.50"/><text x="16" y="8" text-anchor="middle" fill="currentColor" font-family="system-ui, sans-serif" font-size="8" font-weight="750">N</text></svg>' },
    { id: "search-field", name: "Search field", group: glyph, size: "24 x 24", source: "js/map-search.js", marker: 'class="search-field-icon"',
      where: "The magnifier inside the Search screen's text field (map-search.js).",
      svg: `<svg viewBox="0 0 24 24" ${lineAttrs}><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>` },
    { id: "panel-fold-chevron", name: "Panel fold chevron", group: glyph, size: "24 x 24", source: "app.html", marker: 'id="inspectorFold"',
      where: "The button at the top of the panel that shows or hides it; turned over while the panel is folded.",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' },
    { id: "rail-chevron", name: "Rail chevron (RAIL_CHEVRON)", group: glyph, size: "24 x 24", source: "js/app.js", marker: "const RAIL_CHEVRON =",
      where: "The down chevron that folds the Nearby category chip rail, and that opens a group's types on each Map setup row.",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' },
    { id: "rail-chip-check", name: "Rail chip tick (RAIL_CHIP_CHECK)", group: glyph, size: "16 x 16", source: "js/categories.js", marker: "const RAIL_CHIP_CHECK =",
      where: "The ringed tick that draws itself on a selected filter chip in the Nearby rail.",
      svg: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7.25" fill="none" stroke="currentColor" stroke-width="1.2"/><path pathLength="1" d="m4.6 8.3 2.3 2.3 4.5-4.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
    { id: "header-ui-icon", name: "Panel header controls", group: glyph, size: "24 x 24", source: "js/categories.js", marker: "function headerUiIconHtml",
      where: "The small Search, Settings and Community controls used in panel headers.",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>' },
    { id: "external-link", name: "External link (EXTERNAL_LINK_ICON_SVG)", group: glyph, size: "16 x 16 (1em)", source: "js/shared.js", marker: "const EXTERNAL_LINK_ICON_SVG =",
      where: "The box-and-arrow after a link that opens another site in a new tab (place websites, sources, related links).",
      svg: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3H3.5A1.5 1.5 0 0 0 2 4.5v8A1.5 1.5 0 0 0 3.5 14h8a1.5 1.5 0 0 0 1.5-1.5V10"/><path d="M9 2h5v5M14 2 7.5 8.5"/></svg>' },
    { id: "sources-arrow", name: "Sources row arrow (SOURCES_ARROW_SVG)", group: glyph, size: "16 x 16", source: "js/shared.js", marker: "const SOURCES_ARROW_SVG =",
      where: "The arrow at the end of each row of the Sources row (the closing Sources and Links list on towns, places and trees).",
      svg: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3H3.5A1.5 1.5 0 0 0 2 4.5v8A1.5 1.5 0 0 0 3.5 14h8a1.5 1.5 0 0 0 1.5-1.5V10"/><path d="M9 2h5v5M14 2 7.5 8.5"/></svg>' },
    { id: "update-banner", name: "Update available", group: glyph, size: "24 x 24", source: "js/ui.js", marker: '<path d="M21 4v5h-5"/>',
      where: "The circular arrow in the update banner shown when a new version of the app is ready (ui.js, shown by nav.js).",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>' },
    { id: "saved-offline-banner", name: "Saved for offline (tick)", group: glyph, size: "24 x 24", source: "js/ui.js", marker: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', svgLiterals: 0,
      where: "The tick in the one-time Saved for offline banner shown the first time the app has everything cached for offline use (ui.js, shown by nav.js).",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' },
    { id: "saved-offline-banner-close", name: "Saved for offline (close)", group: glyph, size: "24 x 24", source: "js/ui.js", marker: 'class="update-banner-close"',
      where: "The X that closes the Saved for offline banner sooner (ui.js, shown by nav.js).",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>' },
    { id: "map-setup-layers", name: "Map setup (layers)", group: glyph, size: "24 x 24", source: "js/onboarding.js", marker: 'class="onboarding-step-icon onboarding-map-setup-icon"',
      where: "The stacked layers beside the Map setup heading, which asks what to show on the map.",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 7 8.5-3.5L20.5 7 12 10.5 3.5 7Z"/><path d="m3.5 12 8.5 3.5 8.5-3.5"/><path d="m3.5 17 8.5 3.5 8.5-3.5"/></svg>' },
    { id: "show-everything-layers", name: "Show everything (layers)", group: glyph, size: "24 x 24 (18px)", source: "js/app.js", marker: 'class="nearest-more-icon"',
      where: "The stacked layers inside the Show everything button at the foot of a filtered Nearby list (nearbyExcludedRowHtml); the same drawing as the map-setup layers.",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m3.5 7 8.5-3.5L20.5 7 12 10.5 3.5 7Z"/><path d="m3.5 12 8.5 3.5 8.5-3.5"/><path d="m3.5 17 8.5 3.5 8.5-3.5"/></svg>' },
    { id: "report-missing", name: "Something missing", group: glyph, size: "24 x 24", source: "js/report.js", marker: 'class="nearby-missing-icon"',
      where: "The pin with a plus on the Something missing from here? button at the foot of Nearby (report.js).",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6-5.2-6-10a6 6 0 0 1 12 0c0 4.8-6 10-6 10z"/><path d="M12 8.5v5M9.5 11h5"/></svg>' },
    { id: "tree-guide-enlarge", name: "Enlarge (treeGuideEnlargeIcon)", group: glyph, size: "16 x 16 (14px)", source: "js/tree-guide.js", marker: "const treeGuideEnlargeIcon =",
      where: "The corner arrows on a tree-guide picture that opens it full size.",
      svg: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5l-4.5 4.5M6.5 13.5h-4v-4M2.5 13.5l4.5-4.5"/></svg>' },
    { id: "tree-guide-external", name: "Tree guide external link", group: glyph, size: "16 x 16", source: "js/tree-guide.js", marker: 'M9 2.5h4.5V7M13.5 2.5L7.5 8.5',
      where: "The leaving-the-app arrow on a tree-guide row that links to another site.",
      svg: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M12 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/></svg>' },
    { id: "tree-guide-chevron", name: "Tree guide chevron", group: glyph, size: "16 x 16", source: "js/tree-guide.js", marker: '<path d="M6 3l5 5-5 5"/>',
      where: "The right chevron on a tree-guide row that opens another guide page inside the app.",
      svg: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>' },
    { id: "tree-photo-outline", sample: true, name: "Trunk outline (camera)", group: glyph, size: "390 x 520 (fills the view)", source: "js/tree-photos.js", marker: 'class="tree-camera-outline"',
      where: "The dashed guide over the live camera when photographing a veteran tree: stand back until the trunk fits between the lines.",
      svg: `<svg viewBox="0 0 390 520" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-dasharray="18 16" aria-hidden="true"><path d="M135 470C165 445 164 380 160 290C158 245 150 215 130 190"/><path d="M265 470C233 445 228 380 230 290C231 245 240 215 262 190"/><path d="M95 470H305"/></svg>` },
    { id: "walk-thumb", sample: true, name: "Walk route thumbnail", group: "walks", size: "96 x 96", source: "js/walks.js", marker: 'class="walk-thumb-svg"',
      where: "The square route drawing in a walk's thumbnail (walk tiles in lists); drawn from the walk's own route. Shown with a sample route.",
      svg: '<svg class="walk-thumb-svg" viewBox="0 0 96 96" aria-hidden="true"><rect width="96" height="96" rx="10" class="walk-thumb-bg"/><path d="M14 74L30 52L44 58L58 30L72 38L82 18" class="walk-thumb-route" fill="none"/><circle cx="14" cy="74" r="4.5" class="walk-thumb-start"/></svg>' },
    { id: "walk-ring", name: "Walk progress ring", group: "walks", size: "44 x 44", source: "js/walks.js", marker: 'class="walk-ring-track"',
      where: "The ring on a walk tile that fills as stops are reached and reads Done when complete. Shown half full.",
      svg: '<svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true"><circle class="walk-ring-track" cx="22" cy="22" r="18" fill="none"/><circle class="walk-ring-fill" cx="22" cy="22" r="18" fill="none" stroke-dasharray="56.55 113.1" transform="rotate(-90 22 22)"/></svg>' },
    { id: "walk-coin-tick", name: "Walk coin tick", group: "walks", size: "12 x 12", source: "js/walks.js", marker: 'class="walk-coin-tick"',
      where: "The tick laid over a coin on a walk once that coin is earned (stop rows, the walk header total). A coin with no tick is still to earn.",
      svg: '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 6.4 5 8.9l4.5-5.3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
    { id: "walk-map-preview", sample: true, wide: true, name: "Walk map preview", group: "walks", size: "320 x 150", source: "js/walks.js", marker: 'class="walk-map-svg"',
      where: "The large offline map on a walk card: the route over forest, water and roads from our own data. Shown with a sample route.",
      svg: '<svg viewBox="0 0 320 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="320" height="150" class="walk-map-ground"/><path d="M40 120L110 80L170 96L230 50L290 34" class="walk-map-route-casing" fill="none"/><path d="M40 120L110 80L170 96L230 50L290 34" class="walk-map-route" fill="none"/><circle cx="290" cy="34" r="4" class="walk-map-end"/><circle cx="40" cy="120" r="4" class="walk-map-start"/></svg>' },
    { id: "walk-skel-trail", sample: true, wide: true, name: "Walk loading trail", group: "walks", size: "320 x 150", source: "js/walks.js", marker: 'class="walk-skel-trail"',
      where: "The faint route that draws itself over each placeholder card while walks are loading.",
      svg: '<svg viewBox="0 0 320 150" aria-hidden="true"><path d="M36 112C78 118 92 62 134 66S178 118 218 96S244 34 284 40" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
    { id: "moved-figure", wide: true, name: "Moved diagram", group: glyph, size: "variable", source: "js/community.js", marker: 'class="community-moved-fig"',
      where: "The small diagram in Community that shows where a tree was listed against where it was reported (a line between two dots). Shown with sample points.",
      svg: '<svg viewBox="0 0 120 60" width="120" height="60" aria-hidden="true"><line x1="24" y1="40" x2="92" y2="20" stroke="currentColor" stroke-width="2" stroke-dasharray="4 3"/><circle cx="24" cy="40" r="7" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="92" cy="20" r="8" fill="currentColor"/></svg>' },
    { id: "tree-guide-toggle-chevron", svgLiterals: 2, name: "Tree guide toggle chevron (CSS mask)", group: glyph, size: "12 x 12", source: "css/inspector.css", marker: "d='M2.5 4.5L6 8l3.5-3.5'",
      where: "The chevron after Explore / Close on the tree-guide toggle pill, drawn as a CSS mask so it takes the text colour and turns half a turn when open.",
      svg: '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
    { id: "visit-stamp-ink-mask", name: "Visit stamp ink-impression mask (CSS texture, not an icon)", group: glyph, size: "48 x 48", source: "css/inspector.css", marker: "feTurbulence",
      where: "Ink-impression mask for the visit stamp ring, .visit-stamp-ring::before. A fixed-seed noise texture that makes the ring look pressed rather than perfect; it is a mask, so the sample here is shown as the raw noise.",
      svg: '<svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true"><filter id="ds-visit-stamp-noise" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.4" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 7 0 0 0 -1.6"/></filter><rect width="48" height="48" filter="url(#ds-visit-stamp-noise)"/></svg>' },
    // The bird alone, 44 by 40: js/christmas-robin.js draws it with clear room round it, which would only make it smaller here.
    { id: "christmas-robin", name: "Christmas robin", group: glyph, size: "44 x 40", source: "js/christmas-robin.js", marker: "const CHRISTMAS_ROBIN_SVG =",
      where: "The robin button that flies about the screen in the Christmas season (js/christmas-robin.js). Shown facing left, as on screen; the artwork keeps its own fixed colours.",
      svg: '<svg viewBox="0 0 44 40" width="44" height="40" aria-hidden="true" focusable="false"><g transform="matrix(-1 0 0 1 44 0)"><g stroke="#4a3422" stroke-width="1.6" stroke-linecap="round" fill="none"><path d="M19 33v6m-3 0h6M27 33v6m-3 0h6"/></g><g class="christmas-robin-body"><path fill="#6b4a2f" d="M14 24 2 17c-1 4 2 10 11 13z"/><path fill="#7d5636" d="M11 24c0-8 7-13 14-13 1-5 5-8 9-7 4 1 6 5 5 9 0 12-6 21-16 21-7 0-12-4-12-10z"/><path fill="#d9482f" d="M39 12c0 12-5 20-14 21-4-3-4-10 1-14 3-2 6-3 6-7 1-3 7-3 7 0z"/><path fill="#e9ddc8" d="M25 33c-6 1-11-2-12-6 5 0 9 1 12 6z"/><path class="christmas-robin-wing" fill="#5c3f28" d="M14 21c6-4 13-2 14 3-4 5-12 4-14-3z"/><path class="christmas-robin-beak" fill="#e0a526" d="m38 10 6 2-6 3z"/><circle cx="33" cy="10" r="2" fill="#1d1712"/><circle cx="33.6" cy="9.4" r=".7" fill="#fff"/></g></g></svg>' },
  ];

  // The community glyph set (js/community.js COMMUNITY_ICONS): 24px grid, 2px round stroke, currentColor. One entry per key.
  const COMMUNITY_GLYPHS = {
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.3 2-2.3 3.4"/><path d="M12 17h.01"/>',
  swap: '<path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="m17 20 4-4-4-4"/><path d="M21 16H7"/>',
  cross: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  recentre: '<circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="7.2"/><path d="M12 1.5v3.6M12 18.9v3.6M1.5 12h3.6M18.9 12h3.6"/>',
  locate: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.5 8-9V6Z"/><path d="m9 12 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  upload: '<path d="M17.5 18a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.4 9.04 4.5 4.5 0 0 0 7 18"/><path d="M12 12v7m0-7-2.5 2.5M12 12l2.5 2.5"/>',
  sprout: '<path d="M12 21v-9"/><path d="M12 12C12 8 9 6 4 6c0 4 3 6 8 6Z"/><path d="M12 14c0-3 2.5-5 8-5 0 3.5-3 5-8 5Z"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  chevronLeft: '<path d="m15 6-6 6 6 6"/>',
  pinOff: '<path d="M10 20s-5-4.6-5-8.5a5 5 0 0 1 10 0C15 15.4 10 20 10 20Z"/><circle cx="10" cy="11.5" r="1.6"/><circle cx="19" cy="19" r="2" stroke-dasharray="2 2"/>',
  arrowUp: '<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
  leaf: '<path d="M5 19C5 10 10 5 20 4c0 10-5 15-14 15Z"/><path d="M5 19c2-5 5-8 9-10"/>',
  tree: '<path d="M12 21v-6"/><path d="M12 15a5.5 5.5 0 0 0 4-9.3A5 5 0 0 0 7.5 5 5 5 0 0 0 8 15Z"/>',
  };
  const communityWhere = {
    x: "Close buttons on Community sheets and dialogs.",
    check: "Verify, Confirm and the First check badge: the tree or place is right.",
    tag: "No tag (tree) and Name changed (place) choices.",
    help: "No tag, looks wrong: the not-sure choice when checking a tree.",
    swap: "Different tree, Wrong type and the Second opinion badge.",
    cross: "No tree and Closed choices: nothing is there.",
    recentre: "The recentre button on the report map that returns to your position.",
    locate: "Moved choice, the Place spotter badge and the locate buttons.",
    plus: "Add a tree and the Tree finder badge.",
    alert: "Warnings and errors in Community (sync problems, too far away).",
    shield: "Ten checks and Fifty checks badges and the trust notes.",
    clock: "The Week streak badge and waiting-time notes.",
    upload: "Pending uploads: reports queued while offline.",
    sprout: "Seedling-level and new-contributor messages.",
    pinOff: "Pin a bit off choice and report: the tree is there but its pin is slightly out.",
    chevron: "Right chevron on rows that open a detail page in Community.",
    chevronLeft: "The back chevron on a walk's All stops and All checkpoints buttons.",
    arrowUp: "Moving up a level and sort order indicators.",
    edit: "Wrong details: edit a place's hours, phone or website.",
    leaf: "Tree and nature rewards in Community.",
    tree: "Tree markers inside Community and badges.",
  };
  Object.keys(COMMUNITY_GLYPHS).forEach((name, index) => {
    inlineSvgs.push({
      // The shared wrapper in communityIcon() is the one <svg> literal; the first glyph carries it, the rest are paths inside it.
      svgLiterals: index === 0 ? 1 : 0,
      id: `community-${name}`, name: `Community glyph: ${name}`, group: glyph, size: "24 x 24", source: "js/community.js",
      marker: `${name}: '${COMMUNITY_GLYPHS[name]}'`,
      where: communityWhere[name] || "Community panel.",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${COMMUNITY_GLYPHS[name]}</svg>`,
    });
  });

  // The "How we work out age and girth" info mark: the button beside Estimated age and the icon in the sheet's heading (same markup, two literals).
  inlineSvgs.push({
    svgLiterals: 2,
    id: "tree-age-info", name: "Age and girth info", group: glyph, size: "24 x 24", source: "js/inspector.js",
    marker: 'M12 11v5.5',
    where: "The info button beside Estimated age on every tree with an age, and the icon in the heading of the sheet it opens.",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5"/><path d="M12 7.6v.2"/></svg>`,
  });

  // Inline SVG that is deliberately not catalogued, with the reason (the test skips these files).
  const excluded = [
    { source: "js/admin.js", reason: "Data charts and graph marks on the admin dashboard, built from numbers: not icons. The admin page is outside the app's design system." },
  ];

  // ---- Emoji used as icons -------------------------------------------------------------------------------------------
  // `budget[file]` is the number of pictographic emoji characters (Unicode Extended_Pictographic) allowed in that file: it may only go down.
  const emoji = [
    { id: "emoji-pin", name: "Pin", glyph: "\u{1F4CD}", group: "emoji", source: "js/renderer.js", marker: "\u{1F4CD}", where: "The default map pin glyph drawn on the canvas for a place or landmark with no picture (renderer.js), also the fallback in js/app.js and js/categories.js." },
    { id: "emoji-parking", name: "Parking", glyph: "\u{1F17F}️", group: "emoji", source: "js/app.js", marker: "\u{1F17F}️", where: "Landmark pin for car parks when the picture is missing (landmarkTypeEmoji)." },
    { id: "emoji-bicycle", name: "Bicycle parking", glyph: "\u{1F6B2}", group: "emoji", source: "js/app.js", marker: "\u{1F6B2}", where: "Landmark pin for cycle parking (landmarkTypeEmoji)." },
    { id: "emoji-bench", name: "Bench", glyph: "\u{1FA91}", group: "emoji", source: "js/app.js", marker: "\u{1FA91}", where: "Landmark pin for benches (landmarkTypeEmoji)." },
    { id: "emoji-toilets", name: "Toilets", glyph: "\u{1F6BB}", group: "emoji", source: "js/app.js", marker: "\u{1F6BB}", where: "Landmark pin for toilets (landmarkTypeEmoji)." },
    { id: "emoji-water", name: "Drinking water", glyph: "\u{1F6B0}", group: "emoji", source: "js/app.js", marker: "\u{1F6B0}", where: "Landmark pin for drinking water and wells (landmarkTypeEmoji)." },
    { id: "emoji-information", name: "Information", glyph: "ℹ️", group: "emoji", source: "js/app.js", marker: "ℹ️", where: "Landmark pin for information boards (landmarkTypeEmoji)." },
    { id: "emoji-memorial", name: "Memorial", glyph: "\u{1F56F}️", group: "emoji", source: "js/app.js", marker: "\u{1F56F}️", where: "Landmark pin for memorials (landmarkTypeEmoji)." },
    { id: "emoji-monument", name: "Monument", glyph: "\u{1F5FF}", group: "emoji", source: "js/app.js", marker: "\u{1F5FF}", where: "Landmark pin for monuments and boundary stones (landmarkTypeEmoji)." },
    { id: "emoji-archaeology", name: "Archaeological site", glyph: "\u{1F3FA}", group: "emoji", source: "js/app.js", marker: "\u{1F3FA}", where: "Landmark pin for archaeological sites, Roman roads and ruins (landmarkTypeEmoji)." },
    { id: "emoji-museum", name: "Museum and attraction", glyph: "\u{1F3DB}️", group: "emoji", source: "js/app.js", marker: "\u{1F3DB}️", where: "Landmark pin for museums, attractions, buildings, follies and tombs (landmarkTypeEmoji)." },
    { id: "emoji-camp", name: "Camp site", glyph: "⛺", group: "emoji", source: "js/app.js", marker: "⛺", where: "Landmark pin for camp and caravan sites (landmarkTypeEmoji)." },
    { id: "emoji-picnic", name: "Picnic site", glyph: "\u{1F9FA}", group: "emoji", source: "js/app.js", marker: "\u{1F9FA}", where: "Landmark pin for picnic sites (landmarkTypeEmoji)." },
    { id: "emoji-viewpoint", name: "Viewpoint", glyph: "\u{1F52D}", group: "emoji", source: "js/app.js", marker: "\u{1F52D}", where: "Landmark pin for viewpoints (landmarkTypeEmoji)." },
    { id: "emoji-taxi", name: "Taxi", glyph: "\u{1F695}", group: "emoji", source: "js/app.js", marker: "\u{1F695}", where: "Landmark pin for taxi ranks (landmarkTypeEmoji)." },
    { id: "emoji-telephone", name: "Telephone", glyph: "☎️", group: "emoji", source: "js/app.js", marker: "☎️", where: "Landmark pin for telephones (landmarkTypeEmoji)." },
    { id: "emoji-events-venue", name: "Events venue", glyph: "\u{1F39F}️", group: "emoji", source: "js/app.js", marker: "\u{1F39F}️", where: "Landmark pin for event venues (landmarkTypeEmoji)." },
    { id: "emoji-alcohol", name: "Alcohol shop", glyph: "\u{1F377}", group: "emoji", source: "js/app.js", marker: "\u{1F377}", where: "Pin for off-licences and wine shops (landmarkTypeEmoji)." },
    { id: "emoji-chemist", name: "Chemist", glyph: "⚕️", group: "emoji", source: "js/app.js", marker: "⚕️", where: "Pin for chemists (landmarkTypeEmoji)." },
    { id: "emoji-dry-cleaning", name: "Dry cleaning", glyph: "\u{1F454}", group: "emoji", source: "js/app.js", marker: "\u{1F454}", where: "Pin for dry cleaners (landmarkTypeEmoji)." },
    { id: "emoji-cafe", name: "Cafe and tea", glyph: "☕", group: "emoji", source: "js/app.js", marker: "☕", where: "Pin for cafes and tea rooms without art (landmarkTypeEmoji); also the Cafes line in the map legend (app.html)." },
    { id: "emoji-walking", name: "Walking time", glyph: "\u{1F6B6}", group: "emoji", source: "js/inspector.js", marker: "\u{1F6B6}", where: "Before the walking time and distance on a place (inspector.js), for example the walk from you." },
    { id: "emoji-legend-hydrology", name: "Legend: hydrology", glyph: "\u{1F4A7}", group: "emoji", source: "app.html", marker: "\u{1F4A7} Hydrology", where: "Map legend (app.html): water." },
    { id: "emoji-legend-nature", name: "Legend: nature designations", glyph: "\u{1F33F}", group: "emoji", source: "app.html", marker: "\u{1F33F} Nature designations", where: "Map legend (app.html): nature designations." },
    { id: "emoji-legend-gardens", name: "Legend: gardens and parks", glyph: "\u{1F33B}", group: "emoji", source: "app.html", marker: "\u{1F33B} Gardens", where: "Map legend (app.html): gardens and parks." },
    { id: "emoji-legend-trails", name: "Legend: paths and trails", glyph: "\u{1F97E}", group: "emoji", source: "app.html", marker: "\u{1F97E} Paths", where: "Map legend (app.html): paths and trails." },
    { id: "emoji-legend-cows", name: "Legend: cows", glyph: "\u{1F404}", group: "emoji", source: "app.html", marker: "\u{1F404} Cows", where: "Map legend (app.html): cows." },
    { id: "emoji-legend-pubs", name: "Legend: pubs and bars", glyph: "\u{1F37A}", group: "emoji", source: "app.html", marker: "\u{1F37A} Pubs", where: "Map legend (app.html): pubs and bars." },
    { id: "emoji-legend-restaurants", name: "Legend: restaurants", glyph: "\u{1F37D}️", group: "emoji", source: "app.html", marker: "\u{1F37D}️ Restaurants", where: "Map legend (app.html): restaurants." },
    { id: "emoji-legend-trains", name: "Legend: trains", glyph: "\u{1F686}", group: "emoji", source: "app.html", marker: "\u{1F686} Trains", where: "Map legend (app.html): trains." },
    { id: "emoji-legend-buses", name: "Legend: buses", glyph: "\u{1F68C}", group: "emoji", source: "app.html", marker: "\u{1F68C} Buses", where: "Map legend (app.html): buses." },
    { id: "emoji-legend-car-parks", name: "Legend: car parks", glyph: "\u{1F17F}️", group: "emoji", source: "app.html", marker: "\u{1F17F}️ Car parks", where: "Map legend (app.html): car parks." },
    { id: "emoji-legend-plaques", name: "Legend: plaques", glyph: "\u{1FAA7}", group: "emoji", source: "app.html", marker: "\u{1FAA7} Plaques", where: "Map legend (app.html): plaques." },
    { id: "emoji-legend-history", name: "Legend: history", glyph: "\u{1F4DC}", group: "emoji", source: "app.html", marker: "\u{1F4DC} History", where: "Map legend (app.html): history." },
    { id: "emoji-legend-legends", name: "Legend: legends", glyph: "✨", group: "emoji", source: "app.html", marker: "✨ Legends", where: "Map legend (app.html): legends." },
    { id: "emoji-legend-events", name: "Legend: events", glyph: "\u{1F4C5}", group: "emoji", source: "app.html", marker: "\u{1F4C5} Events", where: "Map legend (app.html): events." },
    { id: "emoji-tick", name: "Tick", glyph: "✓", group: "emoji", source: "js/walks.js", marker: "walk-stop-check", where: "The check on a reached walk stop (walks.js), and the stop numeral drawn on the map (renderer.js). A text mark, not counted by the ratchet." },
    { id: "emoji-close", name: "Close and clear", glyph: "✕", group: "emoji", source: "js/map-search.js", marker: "search-clear", where: "The clear button in the search field (map-search.js) and the dismiss buttons on the compass banner (app.html). The multiplication sign is used for close in onboarding, beta notices and the badge moment. A text mark, not counted by the ratchet." },
  ];
  // js/settings.js: the © in the OpenStreetMap credit, which is a legal mark rather than an icon.
  const emojiBudget = { "js/app.js": 26, "js/categories.js": 1, "js/inspector.js": 1, "js/renderer.js": 2, "js/settings.js": 1, "app.html": 16 };

  return { groups, rules, extraFiles, families, needles, inlineSvgs, excluded, emoji, emojiBudget };
});
