// self.__DEV__ is injected into the response by the local dev server (see
// injectDevFlag() in server.js) — the file on disk here never sets it, so a
// production/Netlify deploy (which serves this file untouched) always gets
// IS_DEV === false. This lets local testing bypass the cache-first strategy
// below without needing a CACHE_NAME bump, which only ever happens in CI
// (.github/workflows/cache-version-bump.yml) and so never fires
// while iterating locally before a commit/push.
//
// Netlify deploy previews take the same network-first path. A preview is rebuilt on every push, but the cache
// version only bumps on main, so cache-first there would keep serving the previous push's CSS and JS. Responses
// are still cached for offline use. Production hosts (anything but deploy-preview-*.netlify.app) are unchanged.
const IS_DEPLOY_PREVIEW = /^deploy-preview-[^.]+\.netlify\.app$/.test((self.location && self.location.hostname) || "");
const IS_DEV = self.__DEV__ === true || IS_DEPLOY_PREVIEW;

// Imported separately so post-merge automation can change just the applicable
// version file, rather than colliding with ordinary app and data edits in this file.
importScripts("./js/app-cache-version.js", "./js/data-cache-version.js");
const APP_CACHE_NAME = `forest-finds-app-${APP_CACHE_VERSION}`;
const DATA_CACHE_NAME = `forest-finds-data-${DATA_CACHE_VERSION}`;
// Community findings (/api/community/overlay) change daily and are not part of data/**, so they
// live in a cache of their own with its own version: bumping it never touches the app or data
// caches (and vice versa). Bump COMMUNITY_CACHE_VERSION only if the overlay's shape changes.
const COMMUNITY_CACHE_VERSION = 1;
const COMMUNITY_CACHE_NAME = `forest-finds-community-v${COMMUNITY_CACHE_VERSION}`;
const COMMUNITY_OVERLAY_PATH = "/api/community/overlay";
// Generated pages (/find/<slug>/, /nearby/<slug>/, /places/**, /plaques/<slug>/, /walks/*) a visitor has
// actually opened, so a revisit works offline with that page's own content. Named from
// APP_CACHE_VERSION on purpose: a stored page carries the scripts of the release that served it, so each
// release starts this cache empty and the activate cleanup removes the previous one. Kept apart from the
// shared ./app.html slot, which must stay generic. Capped; the least recently opened page goes first.
const PAGES_CACHE_NAME = `forest-finds-pages-${APP_CACHE_VERSION}`;
const PAGES_CACHE_MAX_ENTRIES = 30;

// The marketing homepage (/, /assets/home/) keeps its files in a cache of its own, served cache first and refreshed
// behind (homeResponse). It ships independently of the app, so the name has no release in it. See spec-marketing.md §5.
const HOME_CACHE_NAME = "forest-finds-home";
// What the homepage's first paint and scripts need: saved as a worker installs.
const HOME_SHELL = [
  "./",
  "./cookie-consent.js",
  "./assets/home/home.css",
  "./assets/home/story.css",
  "./assets/home/home.js",
  "./assets/home/story.js",
  "./assets/home/fonts/RobotoSlab-latin-var.woff2",
  "./assets/home/fonts/Fraunces-latin-var.woff2",
  "./assets/home/fonts/PublicSans-latin-var.woff2",
  "./assets/home/map-icons/oak.png",
  "./assets/home/favicon.png",
];
// What the homepage's 3D forest reads, saved when the page says it is idle (FILL_HOME), with whatever the page has
// loaded or shows. The painted ground is one of two widths, which the page names.
const HOME_FOREST = [
  "./assets/home/forest-3d.js",
  ...["grid", "towns", "walks", "sights", "veteran-walk", "cow-routes", "stills"].map((name) => `./assets/home/story/${name}.json`),
  ...["leaf-beech", "leaf-oak", "leaf-hornbeam", "leaf-holly", "oak", "coin-back", "coin-front", "walk-badges", "walker"].map((name) => `./assets/home/story/${name}.webp`),
  "./data/places-map/trees.webp",
  "./data/places-map/cows.webp",
  "./data/places-map/london.webp",
  ...["leytonstone", "leyton", "wanstead", "woodford", "buckhurst-hill", "chingford", "loughton", "high-beach"].map((slug) => `./data/places-map/towns/${slug}.bin`),
];
const LONGHORNS = "./assets/home/epping-longhorns-768.webp";
// Left in the homepage's cache once the page has asked for its files to be saved: someone has been there.
const HOME_VISITED = "./__home-visited";

// APP_SHELL: Critical app code only — install blocks until all succeed
// "./" is deliberately absent: after the alpha URL split it resolves to the
// marketing homepage, which must never be stored under the app's cache key nor
// be able to satisfy an app navigation. See spec/spec-alpha-access.md.
// Scripts and stylesheets are cached and looked up under the release's own URL ("./js/app.js?v=v445"), the
// URL this release's pages ask for (scripts/release-version.js). An older release's cache holds no such
// entry, so it can never answer for a newer page (nor this cache for an older one): it goes to the network.
const RELEASE_QUERY = `?v=${APP_CACHE_VERSION.replace(/^dev-/, "")}`;
const withRelease = (url) => (/\.(?:js|css)$/.test(url) ? `${url}${RELEASE_QUERY}` : url);
const APP_SHELL = [
  "./app.html",
  "./cookie-consent.js",
  "./manifest.webmanifest",
  "./tree-icon.svg",
  "./css/base.css",
  "./css/filter.css",
  "./css/loading.css",
  "./css/inspector.css",
  "./css/tree-photos.css",
  "./css/map-ui.css",
  "./css/onboarding.css",
  "./css/tracking.css",
  "./assets/fonts/RobotoSlab-latin-var.woff2",
  "./js/theme.js",
  "./js/places-town-still.js",
  "./js/entrance.js",
  "./js/native.js",
  "./js/shared.js",
  "./js/ui.js",
  "./js/categories.js",
  "./js/app-cache-version.js",
  "./js/data-cache-version.js",
  "./js/normalize.js",
  "./js/router-rules.js",
  "./js/section-tabs.js",
  "./js/towns.js",
  "./js/walks.js",
  "./js/walk-progress.js",
  "./js/visit-log.js",
  "./js/walk-checkpoints.js",
  "./js/dom-elements.js",
  "./js/filter-state.js",
  "./js/loader.js",
  "./js/routing.js",
  "./js/icon-motion.js",
  "./js/renderer.js",
  "./js/tree-guide.js",
  "./js/tree-photos.js",
  "./js/town-trees.js",
  "./js/inspector.js",
  "./js/map-gestures.js",
  "./js/nav.js",
  "./js/onboarding.js",
  "./js/permission-asks.js",
  "./js/map-search.js",
  "./js/router.js",
  "./js/location-smoothing.js",
  "./js/tilt.js",
  "./js/event-alert.js",
  "./js/heads-up.js",
  "./js/nearby-ahead.js",
  "./js/ahead-hint.js",
  "./js/settings.js",
  "./js/arrival-story.js",
  "./js/tree-alerts.js",
  "./js/beta-notices.js",
  "./js/report.js",
  "./js/cow-names.js",
  "./js/town-sheet.js",
  "./js/tfl-live-trains.js",
  "./js/tfl-live-buses.js",
  "./js/transit.js",
  "./js/station-lines.js",
  "./js/station-card.js",
  "./js/tfl-sample-arrivals.js",
  "./js/town-trains.js",
  "./js/places-map.js",
  "./js/nav-3d.js",
  "./js/places-map-offline.js",
  "./js/places-map-sway.js",
  "./js/town-entrance.js",
  "./js/walk-confetti.js",
  "./js/walk-recording.js",
  "./js/walk-screen.js",
  "./js/watch-destination.js",
  "./js/widget-state.js",
  "./js/walk-share.js",
  "./js/native-index.js",
  "./js/walk-snapshot.js",
  "./js/walk-lockscreen.js",
  "./js/nearby-lockscreen.js",
  "./js/tracker.js",
  "./js/outbox.js",
  "./js/points-currency.js",
  "./js/haptics.js",
  "./js/community.js",
  "./js/community-leaderboard.js",
  "./js/points-hud.js",
  "./js/collections.js",
  "./js/badge-moment.js",
  "./js/arrival.js",
  "./js/sunset.js",
  "./js/christmas-robin.js",
  "./js/adventure.js",
  "./js/app.js",
].map(withRelease);

// Code the page downloads only when a screen wants it, so it is not part of the shell. A device that has it keeps it
// through a release (keepOptionalCode); one that never opened that screen is not made to download it.
const OPTIONAL_CODE = ["./js/places-map-3d.js"];
const OPTIONAL_CODE_WAIT_MS = 30000;

// DATA_SHELL: Essential data that loads with the app (install blocks until all succeed)
const DATA_SHELL = [
  "./data/trees/index.json",
  "./data/forest-outline.json",
  "./data/boot-places.json",
  "./data/epping-forest-land.geojson",
  "./data/epping-buffer-land.geojson",
  "./data/local-landmarks-food.geojson",
  "./data/local-landmarks-transport.geojson",
  "./data/local-landmarks-gates.geojson",
  "./data/local-landmarks-facilities.geojson",
  "./data/local-landmarks-historic.geojson",
  "./data/local-landmarks-tourism.geojson",
  "./data/local-landmarks-misc.geojson",
  "./data/epping_forest_folklore_locations.json",
  "./data/business-slugs.json",
  "./data/plaque-slugs.json",
  "./data/named-trees.json",
  "./data/towns.json",
  "./data/events.json",
];

// Species guide photos (js/tree-guide.js), 21 small WebP files. Fetched ahead of everything else when missing (see syncData).
const GUIDE_PHOTO_URLS = [
  "./data/trees/guide/beech-bark.webp",
  "./data/trees/guide/beech-leaf.webp",
  "./data/trees/guide/beech-fruit.webp",
  "./data/trees/guide/oak-bark.webp",
  "./data/trees/guide/oak-leaf.webp",
  "./data/trees/guide/oak-fruit.webp",
  "./data/trees/guide/hornbeam-bark.webp",
  "./data/trees/guide/hornbeam-leaf.webp",
  "./data/trees/guide/hornbeam-fruit.webp",
  "./data/trees/guide/holly-bark.webp",
  "./data/trees/guide/holly-leaf.webp",
  "./data/trees/guide/holly-fruit.webp",
  "./data/trees/guide/wild-service-bark.webp",
  "./data/trees/guide/wild-service-leaf.webp",
  "./data/trees/guide/wild-service-fruit.webp",
  "./data/trees/guide/field-maple-bark.webp",
  "./data/trees/guide/field-maple-leaf.webp",
  "./data/trees/guide/field-maple-fruit.webp",
  "./data/trees/guide/ash-bark.webp",
  "./data/trees/guide/ash-leaf.webp",
  "./data/trees/guide/ash-fruit.webp",
];

// Walk stop waymarks are small, optional assets: cache them after boot so offline walk screens keep their markers without blocking install.
const WALK_STOP_BADGE_URLS = [
  "./data/icons/walk-stops/round-waymark.png",
  "./data/icons/walk-stops/waymark-ground-grass.png",
  "./data/icons/walk-stops/blank.png",
  "./data/icons/walk-stops/stop-01.png",
  "./data/icons/walk-stops/stop-02.png",
  "./data/icons/walk-stops/stop-03.png",
  "./data/icons/walk-stops/stop-04.png",
  "./data/icons/walk-stops/stop-05.png",
  "./data/icons/walk-stops/stop-06.png",
  "./data/icons/walk-stops/stop-07.png",
  "./data/icons/walk-stops/stop-08.png",
  "./data/icons/walk-stops/stop-09.png",
  "./data/icons/walk-stops/stop-10.png",
  "./data/icons/walk-stops/stop-11.png",
  "./data/icons/walk-stops/stop-12.png",
  "./data/icons/walk-stops/stop-13.png",
  "./data/icons/walk-stops/stop-14.png",
  "./data/icons/walk-stops/stop-15.png",
  "./data/icons/walk-stops/stop-16.png",
  "./data/icons/walk-stops/stop-17.png",
  "./data/icons/walk-stops/stop-18.png",
  "./data/icons/walk-stops/stop-19.png",
  "./data/icons/walk-stops/stop-20.png",
];

// Town and walk badges are shown at 28–88 CSS pixels and come in three generated sizes. The town badges are saved
// ahead of use at every size this device renders (~1.4 MB at 384 px, 12 towns). The walk badges (beta, ~18 MB) and
// the 384 px achievement badges made a first visit much heavier: each is saved the first time it is shown (the
// runtime handler below), and offline a copy never seen is answered by a saved size or a plain walk picture.
const WALK_BADGE_SIZES = [96, 192, 384];
// What install fetches for a device that has not said which sizes it renders: nobody gets 384 px unasked.
const INSTALL_DEFAULT_BADGE_SIZES = [96, 192];
const TOWN_BADGE_IDS = [
  "buckhurst-hill", "chingford", "epping", "high-beach", "leytonstone",
  "leyton", "loughton", "theydon-bois", "waltham-abbey", "walthamstow", "wanstead", "woodford",
];
// Smallest size first: the install fetch and the data sync work through this list in order.
const RESPONSIVE_BADGE_URLS = WALK_BADGE_SIZES.flatMap((size) =>
  TOWN_BADGE_IDS.map((id) => `./data/icons/town-${id}-badge-${size}.png`)
);
// Walks data (beta, gated in js/loader.js). In neither list below: a device without the beta never downloads them. The page's own
// fetch lands them in the data cache once the gate is open, and the data sync then keeps those cached copies fresh.
// (./data/walks.json, ./data/walks-trails.json and ./data/walk-checkpoints.json: only walk cards and screens read the last)

// Additional data files — cached opportunistically; individual failures do not break install
const DATA_CACHE_OPPORTUNISTIC = [
  // Species guide photos first: tiny, and the sync below works through this list in order
  ...GUIDE_PHOTO_URLS,
  ...WALK_STOP_BADGE_URLS,
  ...RESPONSIVE_BADGE_URLS,

  // The town trees' species pictures (js/town-trees.js) are not listed: each is cached the first time it is shown, and
  // offline an unsaved one is answered with tree.png. Field Maple is listed because veteran trees use it too.
  "./data/icons/trees/field-maple.png",

  // The flat map's big files. The page downloads them when it wants them (/places/ in 3D not until something does), so an
  // update does not wait for them: one not cached yet arrives behind the install, or with the next data sync.
  "./data/local-roads.geojson",
  "./data/local-paths.geojson",
  "./data/local-environment.geojson",
  "./data/local-environment-buildings.geojson",

  // Tree data chunks
  "./data/trees/chunk-lat0_lon0.json",
  "./data/trees/chunk-lat5158_lon0.json",
  "./data/trees/chunk-lat5159_lon0.json",
  "./data/trees/chunk-lat5159_lon1.json",
  "./data/trees/chunk-lat5160_lon0.json",
  "./data/trees/chunk-lat5161_lon0.json",
  "./data/trees/chunk-lat5161_lon1.json",
  "./data/trees/chunk-lat5161_lon3.json",
  "./data/trees/chunk-lat5161_lon4.json",
  "./data/trees/chunk-lat5162_lon1.json",
  "./data/trees/chunk-lat5162_lon2.json",
  "./data/trees/chunk-lat5162_lon3.json",
  "./data/trees/chunk-lat5162_lon4.json",
  "./data/trees/chunk-lat5163_lon-1.json",
  "./data/trees/chunk-lat5163_lon0.json",
  "./data/trees/chunk-lat5163_lon1.json",
  "./data/trees/chunk-lat5163_lon2.json",
  "./data/trees/chunk-lat5163_lon3.json",
  "./data/trees/chunk-lat5164_lon-1.json",
  "./data/trees/chunk-lat5164_lon0.json",
  "./data/trees/chunk-lat5164_lon1.json",
  "./data/trees/chunk-lat5164_lon2.json",
  "./data/trees/chunk-lat5164_lon3.json",
  "./data/trees/chunk-lat5164_lon4.json",
  "./data/trees/chunk-lat5165_lon0.json",
  "./data/trees/chunk-lat5165_lon1.json",
  "./data/trees/chunk-lat5165_lon2.json",
  "./data/trees/chunk-lat5165_lon3.json",
  "./data/trees/chunk-lat5165_lon4.json",
  "./data/trees/chunk-lat5165_lon5.json",
  "./data/trees/chunk-lat5165_lon6.json",
  "./data/trees/chunk-lat5166_lon1.json",
  "./data/trees/chunk-lat5166_lon3.json",
  "./data/trees/chunk-lat5166_lon4.json",
  "./data/trees/chunk-lat5166_lon5.json",
  "./data/trees/chunk-lat5166_lon6.json",
  "./data/trees/chunk-lat5166_lon7.json",
  "./data/trees/chunk-lat5166_lon8.json",
  "./data/trees/chunk-lat5167_lon3.json",
  "./data/trees/chunk-lat5167_lon4.json",
  "./data/trees/chunk-lat5167_lon5.json",
  "./data/trees/chunk-lat5167_lon6.json",
  "./data/trees/chunk-lat5167_lon7.json",
  "./data/trees/chunk-lat5167_lon8.json",
  "./data/trees/chunk-lat5168_lon6.json",
  "./data/trees/chunk-lat5168_lon7.json",
  "./data/trees/chunk-lat5168_lon8.json",
  "./data/trees/chunk-lat5169_lon10.json",
  "./data/trees/chunk-lat5169_lon3.json",
  "./data/trees/chunk-lat5169_lon4.json",
  "./data/trees/chunk-lat5169_lon5.json",
  "./data/trees/chunk-lat5170_lon12.json",
  "./data/trees/chunk-lat5171_lon12.json",
  "./data/trees/chunk-lat5171_lon13.json",
  "./data/trees/chunk-lat5171_lon14.json",

  // Icons
  "./data/icons/admin-apple-touch-icon.png",
  "./data/icons/admin-favicon.png",
  "./data/icons/apple-touch-icon.png",
  "./data/icons/art.png",
  "./data/icons/beer.png",
  "./data/icons/blue-plaques.png",
  "./data/icons/boudica-hillforts.png",
  "./data/icons/bus.png",
  "./data/icons/cafe.png",
  "./data/icons/campsite.png",
  "./data/icons/celebreties.png",
  "./data/icons/church.png",
  "./data/icons/badges/epping-plaque-hunter-96.png",
  "./data/icons/detail/access-v1.png",
  "./data/icons/detail/address-v1.png",
  "./data/icons/detail/distance-v1.png",
  "./data/icons/detail/hours-v1.png",
  "./data/icons/detail/phone-professional.png",
  "./data/icons/detail/railway-v1.png",
  "./data/icons/detail/record-v1.png",
  "./data/icons/detail/register-match-v1.png",
  "./data/icons/detail/source-v1.png",
  "./data/icons/detail/surface-v1.png",
  "./data/icons/detail/tree-tag-plate-01-scratched-silver.webp",
  "./data/icons/detail/tree-tag-plate-02-moss-left.webp",
  "./data/icons/detail/tree-tag-plate-03-lichen-right.webp",
  "./data/icons/detail/type-v1.png",
  "./data/icons/detail/website-v1.png",
  "./data/icons/badges/epping-plaque-hunter-192.png",
  "./data/icons/badges/fifty-checks-96.png",
  "./data/icons/badges/fifty-checks-192.png",
  "./data/icons/badges/first-check-96.png",
  "./data/icons/badges/first-check-192.png",
  "./data/icons/badges/loughton-plaque-hunter-96.png",
  "./data/icons/badges/loughton-plaque-hunter-192.png",
  "./data/icons/badges/place-spotter-96.png",
  "./data/icons/badges/place-spotter-192.png",
  "./data/icons/badges/plaque-completist-96.png",
  "./data/icons/badges/plaque-completist-192.png",
  "./data/icons/badges/second-opinion-96.png",
  "./data/icons/badges/second-opinion-192.png",
  "./data/icons/badges/ten-checks-96.png",
  "./data/icons/badges/ten-checks-192.png",
  "./data/icons/badges/tree-finder-96.png",
  "./data/icons/badges/tree-finder-192.png",
  "./data/icons/badges/week-streak-96.png",
  "./data/icons/badges/week-streak-192.png",
  "./data/icons/coin/coin-back-16.png",
  "./data/icons/coin/coin-back-32.png",
  "./data/icons/coin/coin-back-64.png",
  "./data/icons/coin/coin-back-128.png",
  "./data/icons/coin/coin-front-16.png",
  "./data/icons/coin/coin-front-32.png",
  "./data/icons/coin/coin-front-64.png",
  "./data/icons/coin/coin-front-128.png",
  "./data/icons/coin/coin-front-shimmer-16.png",
  "./data/icons/coin/coin-front-shimmer-32.png",
  "./data/icons/coin/coin-front-shimmer-64.png",
  "./data/icons/coin/coin-front-shimmer-128.png",
  "./data/icons/coin/coin-simple-32.png",
  "./data/icons/coin/coin-simple-64.png",
  "./data/icons/coin/coin-simple-96.png",
  "./data/icons/coin/coin-simple-128.png",
  "./data/icons/coin/levels/seedling-front-16.png",
  "./data/icons/coin/levels/seedling-front-32.png",
  "./data/icons/coin/levels/seedling-front-64.png",
  "./data/icons/coin/levels/seedling-front-128.png",
  "./data/icons/coin/levels/seedling-front-256.png",
  "./data/icons/coin/levels/sapling-front-16.png",
  "./data/icons/coin/levels/sapling-front-32.png",
  "./data/icons/coin/levels/sapling-front-64.png",
  "./data/icons/coin/levels/sapling-front-128.png",
  "./data/icons/coin/levels/sapling-front-256.png",
  "./data/icons/coin/levels/woodward-front-16.png",
  "./data/icons/coin/levels/woodward-front-32.png",
  "./data/icons/coin/levels/woodward-front-64.png",
  "./data/icons/coin/levels/woodward-front-128.png",
  "./data/icons/coin/levels/woodward-front-256.png",
  "./data/icons/coin/levels/warden-front-16.png",
  "./data/icons/coin/levels/warden-front-32.png",
  "./data/icons/coin/levels/warden-front-64.png",
  "./data/icons/coin/levels/warden-front-128.png",
  "./data/icons/coin/levels/warden-front-256.png",
  "./data/icons/coin/levels/verderer-front-16.png",
  "./data/icons/coin/levels/verderer-front-32.png",
  "./data/icons/coin/levels/verderer-front-64.png",
  "./data/icons/coin/levels/verderer-front-128.png",
  "./data/icons/coin/levels/verderer-front-256.png",
  "./data/icons/coin/levels/conservator-front-16.png",
  "./data/icons/coin/levels/conservator-front-32.png",
  "./data/icons/coin/levels/conservator-front-64.png",
  "./data/icons/coin/levels/conservator-front-128.png",
  "./data/icons/coin/levels/conservator-front-256.png",
  "./data/icons/coin/levels/master-of-the-forest-front-16.png",
  "./data/icons/coin/levels/master-of-the-forest-front-32.png",
  "./data/icons/coin/levels/master-of-the-forest-front-64.png",
  "./data/icons/coin/levels/master-of-the-forest-front-128.png",
  "./data/icons/coin/levels/master-of-the-forest-front-256.png",
  "./data/icons/compass.png",
  "./data/icons/cow.png",
  "./data/icons/crown.png",
  "./data/icons/distance.png",
  "./data/icons/tree.png",
  "./data/icons/tree-dead.png",
  "./data/icons/monarchs/william-i.png",
  "./data/icons/monarchs/edward-the-confessor.png",
  "./data/icons/monarchs/henry-viii.png",
  "./data/icons/monarchs/elizabeth-i.png",
  "./data/icons/monarchs/charles-i.png",
  "./data/icons/monarchs/oliver-cromwell.png",
  "./data/icons/monarchs/charles-ii.png",
  "./data/icons/monarchs/george-iii.png",
  "./data/icons/monarchs/queen-victoria.png",
  "./data/icons/monarchs/edward-vii.png",
  "./data/icons/monarchs/george-v.png",
  "./data/icons/monarchs/elizabeth-ii.png",
  "./data/icons/monarchs/charles-iii.png",
  "./data/icons/monarchs/william-ii.png",
  "./data/icons/monarchs/henry-i.png",
  "./data/icons/monarchs/henry-ii.png",
  "./data/icons/monarchs/henry-iii.png",
  "./data/icons/monarchs/henry-iv.png",
  "./data/icons/monarchs/henry-v.png",
  "./data/icons/monarchs/henry-vi.png",
  "./data/icons/monarchs/henry-vii.png",
  "./data/icons/monarchs/stephen.png",
  "./data/icons/monarchs/richard-i.png",
  "./data/icons/monarchs/richard-ii.png",
  "./data/icons/monarchs/richard-iii.png",
  "./data/icons/monarchs/king-john.png",
  "./data/icons/monarchs/edward-i.png",
  "./data/icons/monarchs/edward-ii.png",
  "./data/icons/monarchs/edward-iii.png",
  "./data/icons/monarchs/edward-iv.png",
  "./data/icons/monarchs/edward-vi.png",
  "./data/icons/monarchs/george-i.png",
  "./data/icons/monarchs/george-ii.png",
  "./data/icons/monarchs/george-iv.png",
  "./data/icons/monarchs/george-vi.png",
  "./data/icons/monarchs/william-iv.png",
  "./data/icons/monarchs/james-i.png",
  "./data/icons/monarchs/james-ii.png",
  "./data/icons/monarchs/william-iii-mary-ii.png",
  "./data/icons/monarchs/anne.png",
  "./data/icons/monarchs/mary-i.png",
  "./data/icons/education.png",
  "./data/icons/event.png",
  "./data/icons/community/warning-v1.png",
  "./data/icons/favicon.png",
  "./data/icons/feedback.png",
  "./data/icons/film.png",
  "./data/icons/filter.png",
  "./data/icons/food.png",
  "./data/icons/gate.png",
  "./data/icons/historic.png",
  "./data/icons/history.png",
  "./data/icons/home.png",
  "./data/icons/icon-192.png",
  "./data/icons/icon-512.png",
  "./data/icons/icon-maskable-512.png",
  "./data/icons/landmark-archaeological.png",
  "./data/icons/landmark-bench.png",
  "./data/icons/landmark-bicycle-parking.png",
  "./data/icons/landmark-campsite.png",
  "./data/icons/landmark-drinking-water.png",
  "./data/icons/landmark-dry-cleaning.png",
  "./data/icons/landmark-information.png",
  "./data/icons/landmark-memorial.png",
  "./data/icons/landmark-monument.png",
  "./data/icons/landmark-museum.png",
  "./data/icons/landmark-parking.png",
  "./data/icons/landmark-picnic.png",
  "./data/icons/landmark-taxi.png",
  "./data/icons/landmark-telephone.png",
  "./data/icons/landmark-toilets.png",
  "./data/icons/landmark-viewpoint.png",
  "./data/icons/ghost.png",
  "./data/icons/legends.png",
  "./data/icons/literature.png",
  "./data/icons/medicine.png",
  "./data/icons/national-rail.png",
  "./data/icons/overground.png",
  "./data/icons/nature.png",
  "./data/icons/nearby.png",
  "./data/icons/loading.png",
  "./data/icons/road.png",
  "./data/icons/railway.png",
  "./data/icons/oak.png",
  "./data/icons/pin.png",
  "./data/icons/plaques.png",
  "./data/icons/pub-crawl.png",
  "./data/icons/politics.png",
  "./data/icons/ponds.png",
  "./data/icons/restaurant.png",
  "./data/icons/royal-hunting-forest.png",
  "./data/icons/save-forest.png",
  "./data/icons/science.png",
  "./data/icons/settings.png",
  "./data/icons/shop.png",
  "./data/icons/signal.png",
  "./data/icons/social-history.png",
  "./data/icons/stories.png",
  "./data/icons/theatre.png",
  "./data/icons/tick.png",
  "./data/icons/town-buckhurst-hill-sign.png",
  "./data/icons/town-buckhurst-hill-sign-no-post.png",
  "./data/icons/town-buckhurst-hill-badge.png",
  "./data/icons/town-buckhurst-hill.png",
  "./data/icons/town-chingford-sign.png",
  "./data/icons/town-chingford-sign-no-post.png",
  "./data/icons/town-chingford-badge.png",
  "./data/icons/town-chingford.png",
  "./data/icons/town-epping-forest-sign.png",
  "./data/icons/town-epping-sign.png",
  "./data/icons/town-epping-sign-no-post.png",
  "./data/icons/town-epping-badge.png",
  "./data/icons/town-epping.png",
  "./data/icons/town-high-beach-sign.png",
  "./data/icons/town-high-beach-sign-no-post.png",
  "./data/icons/town-high-beach-badge.png",
  "./data/icons/town-high-beach.png",
  "./data/icons/town-waltham-abbey-sign.png",
  "./data/icons/town-waltham-abbey-sign-no-post.png",
  "./data/icons/town-waltham-abbey-badge.png",
  "./data/icons/town-walthamstow-sign.png",
  "./data/icons/town-walthamstow-sign-no-post.png",
  "./data/icons/town-walthamstow-badge.png",
  "./data/icons/town-walthamstow.png",
  "./data/icons/town-waltham-abbey.png",
  "./data/icons/town-leytonstone-sign.png",
  "./data/icons/town-leytonstone-sign-no-post.png",
  "./data/icons/town-leytonstone-badge.png",
  "./data/icons/town-leytonstone.png",
  "./data/icons/town-leyton-sign.png",
  "./data/icons/town-leyton-sign-no-post.png",
  "./data/icons/town-leyton-badge.png",
  "./data/icons/town-leyton.png",
  "./data/icons/epping-forest-sign.png",
  "./data/icons/ui-search.png",
  "./data/icons/ui-community.png",
  "./data/icons/ui-settings-heritage.png",
  "./data/icons/town-loughton-sign.png",
  "./data/icons/town-loughton-sign-no-post.png",
  "./data/icons/town-loughton-badge.png",
  "./data/icons/town-loughton.png",
  "./data/icons/town-theydon-bois-sign.png",
  "./data/icons/town-theydon-bois-sign-no-post.png",
  "./data/icons/town-theydon-bois-badge.png",
  "./data/icons/town-theydon-bois.png",
  "./data/icons/town-wanstead-sign.png",
  "./data/icons/town-wanstead-sign-no-post.png",
  "./data/icons/town-wanstead-badge.png",
  "./data/icons/town-wanstead.png",
  "./data/icons/town-woodford-sign.png",
  "./data/icons/town-woodford-sign-no-post.png",
  "./data/icons/town-woodford-badge.png",
  "./data/icons/town-woodford.png",
  "./data/icons/trees/ash.png",
  "./data/icons/trees/beach.png",
  "./data/icons/trees/holly.png",
  "./data/icons/trees/hornbeam.png",
  "./data/icons/trees/logo.png",
  "./data/icons/trees/oak.png",
  "./data/icons/trees/wild.png",
  "./data/icons/turpins-trail.png",
  "./data/icons/underground.png",
  "./data/icons/walking.png",
  "./data/icons/walking-small.png",
  "./data/icons/walking-large.png",
  "./data/icons/walking-far.png",
  "./data/icons/walking-detail.png",
  "./data/icons/walks-walking.png",
  "./data/icons/walk-start-large.png",
  "./data/icons/walk-start.png",
  "./data/icons/walk-open-in-maps.png",
  "./data/icons/walk-share.png",
  "./data/icons/walks-waymarked.png",
  "./data/icons/external-link.png",
  "./data/icons/difficulty-mountain.png",
  "./data/icons/walk-stat-stops.png",
  "./data/icons/walk-stat-distance.png",
  "./data/icons/walk-stat-time.png",
  "./data/icons/did-you-know.png",
  "./data/icons/waymarked.png",
  "./data/icons/wwII.png",
];

// A forced refresh must be able to repair a partially populated data cache as well as
// revalidate the entries it already has. Keep this derived list next to the two source lists so
// adding a new offline asset cannot make the refresh path forget to download it.
const ALL_DATA_URLS = [...new Set([...GUIDE_PHOTO_URLS, ...DATA_SHELL, ...DATA_CACHE_OPPORTUNISTIC])];

// A phone shows each town badge at one of three generated sizes, chosen by its own screen density, so
// it needs only those sizes cached, not all three. The page says
// which size(s) it renders (js/nav.js deviceBadgeSizes) and the worker remembers it. A device that never
// said falls back to every size. A size nobody precached is cached the first time it is used (the
// runtime handler below), and offline a never-seen size is answered with a cached sibling.
const BADGE_URL_SET = new Set(RESPONSIVE_BADGE_URLS);
const BADGE_SIZE_PATTERN = /-(\d+)\.png$/;
function normaliseBadgeSizes(sizes) {
  if (!Array.isArray(sizes)) return null;
  const valid = [...new Set(sizes.map(Number))].filter((size) => WALK_BADGE_SIZES.includes(size));
  return valid.length > 0 ? valid.sort((a, b) => a - b) : null;
}
// The data URLs this device needs offline: everything, minus badge sizes it does not render.
function neededDataUrls(sizes) {
  const wanted = normaliseBadgeSizes(sizes);
  if (!wanted) return ALL_DATA_URLS;
  return ALL_DATA_URLS.filter((url) => !BADGE_URL_SET.has(url) || wanted.includes(Number(BADGE_SIZE_PATTERN.exec(url)[1])));
}

// Helper: determine if a path is app code vs data
// The map application's own navigable URLs -- its five screen paths, each a pretty URL
// rewritten to /app.html by netlify.toml and server.js, plus the underlying file itself.
// /app is NOT one of these any more: it is a bare redirect to /nearby (netlify.toml,
// server.js), so it is deliberately left to the network like any other unrecognised path.
// Anything else -- the homepage, the reports, the terms page -- is a network page the app
// cache must not answer for.
const APP_SCREEN_PATHS = new Set(["/nearby", "/nearby/search", "/nearby/filter", "/settings", "/feedback", "/community"]);
// Every one of these five (plus app.html itself) returns byte-identical content -- they're the
// same static file, reached by different client-side routes layered on top of it -- so answering
// them all from the one shared "./app.html" key (see the navigate branch in the fetch handler
// below) is always correct for them.
function isStableAppShellPath(pathname) {
  return APP_SCREEN_PATHS.has(pathname) || pathname === "/app.html" || pathname.endsWith("/app.html");
}

// /nearby/<slug>/ (scripts/generate-find-pages.js -- ~29 category pages), /find/<slug>/
// (scripts/generate-business-pages.js -- ~1,500 business/location pages, plus /find/events/), /plaques/<slug>/
// (the same script -- one page per plaque, the same shell treatment as /find/<slug>/),
// /places/<town>/ (scripts/generate-find-pages.js -- the app page itself, with the town as static markup) and
// /places/<town>/<category>/ (the app page itself, pre-filtered to a town category)
// are a different case: each one returns its OWN distinct HTML (a different <title>, JSON-LD and
// initial inspector body), templated off app.html at build time but not identical to it or to
// each other. Writing any single one of them into the shared "./app.html" cache slot the way the
// stable paths above do would make that slot's content depend on whichever of these 1,500+ pages
// a visitor last happened to load -- the next offline navigation to a *different* one of them
// would then see that wrong page's title and JSON-LD. So these are never written to that cache
// slot; they're read from it only as a last-resort offline fallback (see the navigate
// branch below), keeping it exactly as generic as it already is for the five stable paths above.
const FIND_PAGE_PATTERN = /^\/(?:walks(?:\/[a-z0-9-]+)?|(?:nearby|find|plaques)\/[a-z0-9-]+|places(?:\/[a-z0-9-]+(?:\/[a-z0-9-]+)?)?)\/?$/;
function isGeneratedPageNavigation(pathname) {
  return FIND_PAGE_PATTERN.test(pathname);
}

// How long a /walks, /places/ or /find/ page may wait on the network before the cached shell is
// shown. Longer than a healthy mobile round trip, shorter than the app's own 4 s towns.json bound.
const GENERATED_PAGE_TIMEOUT_MS = 3000;

// One key per page: the query, hash and trailing slash do not make a different page.
function pageCacheKey(url) {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "") || "/"}`;
}

// Cache API order is oldest-written first, so a page's place in keys() is its recency: opening a page
// removes and rewrites its entry (no network involved) and the cap drops from the front.
let pagesCacheQueue = Promise.resolve();
function inPagesQueue(task) {
  const run = pagesCacheQueue.then(task, task);
  pagesCacheQueue = run.catch(() => {});
  return run;
}

async function storePage(request, response) {
  // Only a real page: 200, same origin, not a redirect (a captive portal's usual answer), HTML, and
  // carrying this app's own scripts (a portal's sign-in page can answer 200 HTML for any URL).
  const type = response.headers.get("content-type") || "";
  if (response.status !== 200 || response.redirected || response.type === "opaque" || !/^text\/html/i.test(type)) return;
  const copy = response.clone();
  const text = await copy.clone().text();
  if (!text.includes("js/app-cache-version.js")) return;
  // A newer release is installing or waiting: this page already references its scripts, which this
  // release's cache must not hold (the page cache is named from this release's version).
  const newerRelease = () => Boolean(self.registration && (self.registration.waiting || self.registration.installing));
  if (newerRelease() || !(await canOpenPage(text))) return;
  const key = pageCacheKey(request.url);
  await inPagesQueue(async () => {
    // Re-checked here: the release may have started installing while this write waited its turn.
    if (newerRelease()) return;
    const cache = await caches.open(PAGES_CACHE_NAME);
    await cache.delete(key);
    await cache.put(key, copy);
    await trimPages(cache);
  });
}

async function trimPages(cache) {
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - PAGES_CACHE_MAX_ENTRIES))) await cache.delete(old);
}

async function storedPage(request) {
  const cache = await caches.open(PAGES_CACHE_NAME);
  const key = pageCacheKey(request.url);
  const saved = await cache.match(key);
  if (!saved) return undefined;
  // Opening it again makes it the most recent.
  // The refresh runs in the queue and re-reads the entry there: a fresher copy stored meanwhile is
  // kept as is, and an entry evicted meanwhile is not brought back.
  inPagesQueue(async () => {
    const current = await cache.match(key);
    if (!current) return;
    await cache.delete(key);
    await cache.put(key, current);
    await trimPages(cache);
  }).catch(() => {});
  return saved;
}

// Whether this device holds what a page from the network names. This release's scripts are all here (install is all
// or nothing). A newer release's page is usable only once that release's own worker has saved its whole shell:
// showing it earlier, on a weak signal, loads half an app.
async function canOpenPage(html) {
  const others = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css)\?v=v\d+)"/g)]
    .map((match) => new URL(match[1], self.location.href).href)
    .filter((url) => !url.endsWith(RELEASE_QUERY));
  for (const url of others) if (!(await caches.match(url))) return false;
  return true;
}

// A newer release that has finished installing is waiting for the page to ask for it. A navigation that
// reached the network and got the app's own page is the moment to apply it: that page asks for the new
// release's URLs, which this older worker answers from the waiting release's saved shell (otherReleaseMatch)
// until the new worker takes over. (Offline or on a captive portal this is never reached, so the
// release in use keeps its complete shell.)
function applyWaitingUpdate(response) {
  const waiting = self.registration && self.registration.waiting;
  if (!waiting || !response || !response.ok) return;
  response.clone().text().then((text) => {
    if (text.includes("js/app-cache-version.js")) waiting.postMessage({ type: "SKIP_WAITING" });
  }).catch(() => {});
}

function generatedPageResponse(request, cachedShell) {
  const network = fetch(request);
  // Whichever way the raced fetch ends after the timeout, it must not surface as unhandled.
  network.catch(() => {});
  // The page the visitor opened before, then the generic shell.
  const fallback = async () => (await storedPage(request).catch(() => undefined)) || (await cachedShell().catch(() => undefined));
  // A page that answers is remembered, even after the timeout has already shown a stored copy.
  network.then((response) => storePage(request, response)).catch(() => {});
  // The page has arrived only once its whole body has: a link that drops halfway would leave half an app.
  const arrived = network.then(async (response) => ({
    response,
    html: !IS_DEV && response.status === 200 ? await response.clone().text() : "",
  }));
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(async () => {
      const shell = await fallback();
      if (shell) settle(shell);
    }, GENERATED_PAGE_TIMEOUT_MS);
    arrived.then(
      async ({ response, html }) => {
        clearTimeout(timer);
        // A fast 5xx is as unusable as a rejection: show the cached shell when there is one, else the error as it is.
        // So is a newer release's page whose shell is not saved yet.
        const usable = response.status < 500
          && (!html.includes("js/app-cache-version.js") || (await canOpenPage(html).catch(() => false)));
        const shell = usable ? undefined : await fallback();
        // Only the page the visitor actually got is a reason to switch releases: a slow answer that arrives
        // after the cached shell was shown must leave that (older) page on the worker that matches it.
        if (!shell && !settled) applyWaitingUpdate(response);
        settle(shell || response);
      },
      async () => {
        clearTimeout(timer);
        const shell = await fallback();
        // Offline with no shell cached: surface the network's own failure, as before.
        if (shell) settle(shell);
        else settle(network);
      }
    );
  });
}

function isAppNavigation(pathname) {
  return isStableAppShellPath(pathname) || isGeneratedPageNavigation(pathname);
}

function isAppCodePath(pathname) {
  // App code: CSS, JS, HTML, SVG, manifest
  return (
    pathname.endsWith(".css") ||
    pathname.endsWith(".js") ||
    pathname.endsWith(".html") ||
    pathname.endsWith(".svg") ||
    pathname.endsWith(".webmanifest") ||
    APP_SCREEN_PATHS.has(pathname)
  );
}

// The one font the app serves itself (css/base.css), saved with the app shell. No other .woff2 is the app's.
const APP_FONT_PATH = new URL("./assets/fonts/RobotoSlab-latin-var.woff2", self.location.href).pathname;
const isAppFont = (url) => url.origin === self.location.origin && url.pathname === APP_FONT_PATH;

function isDataPath(pathname) {
  // Data: anything under /data/ or icons
  return pathname.startsWith("/data/");
}

// ---------- the marketing homepage (spec-marketing.md §5) ----------
const workerPath = (path) => new URL(path, self.location.href).pathname;
const HOME_PATHS = [workerPath("./"), workerPath("./index.html")];
const isHomeFile = (url) => url.origin === self.location.origin
  && (url.pathname.startsWith(workerPath("./assets/home/")) || (url.pathname === workerPath("./cookie-consent.js") && !url.search));
const homeKey = () => new URL("./", self.location.href).href;

// Only a real file of the site is kept: not an error, a redirect or a captive portal's sign-in page.
async function usableHomeFile(key, response) {
  if (!response.ok || response.redirected || response.type === "opaque") return false;
  const html = /^text\/html/i.test(response.headers.get("content-type") || "");
  if (key !== homeKey()) return !html;
  return (await response.clone().text()).includes("assets/home/story.js");
}

// The next release of the saved homepage, fetched whole and kept aside until the homepage is next opened, so that a page
// is never made of one release's HTML and another's scripts. READY says all of it came; TAKEN, that it is now in use.
const HOME_NEXT_NAME = `${HOME_CACHE_NAME}-next`;
const HOME_NEXT_READY = "./__home-next-ready";
const HOME_NEXT_TAKEN = "./__home-next-taken";

// The writes of one swap at a time. Nothing waits on the network in here.
let homeWrites = Promise.resolve();
const writeHome = (work) => (homeWrites = homeWrites.then(work).catch(() => {}));

const homeNext = async () => ((await caches.keys()).includes(HOME_NEXT_NAME) ? caches.open(HOME_NEXT_NAME) : null);

async function takeNextHome() {
  const next = await homeNext();
  if (!next || !(await next.match(HOME_NEXT_READY))) return;
  // This one write is the swap: from here the set aside answers first, whether or not the copying below is finished.
  await next.put(HOME_NEXT_TAKEN, new Response("1"));
  const cache = await caches.open(HOME_CACHE_NAME);
  for (const { url } of await next.keys()) {
    if (!url.includes("/__home-next-")) await cache.put(url, await next.match(url));
  }
  for (const url of await (await next.match(HOME_NEXT_READY)).json()) await cache.delete(url);
  await caches.delete(HOME_NEXT_NAME);
}

async function savedHomeFile(key) {
  const next = await homeNext();
  const taken = next && (await next.match(HOME_NEXT_TAKEN)) ? await next.match(key, { ignoreVary: true }) : null;
  return taken || (await caches.open(HOME_CACHE_NAME)).match(key, { ignoreVary: true });
}

const sameBytes = (a, b) => a.byteLength === b.byteLength && new Uint8Array(a).every((byte, i) => byte === new Uint8Array(b)[i]);

// The homepage's own scripts, styles, fonts and icons, as its HTML names them.
function homeFilesNamed(html) {
  const tags = html.match(/<(?:script|link)\b[^>]*>/gi) || [];
  return tags.filter((tag) => /^<script/i.test(tag) || /\brel=["'](?:stylesheet|preload|modulepreload|icon|apple-touch-icon)["']/i.test(tag))
    .map((tag) => /\s(?:src|href)=["']([^"']+)["']/i.exec(tag)?.[1]).filter(Boolean)
    .map((address) => new URL(address, homeKey())).filter(isHomeFile).map((url) => url.href);
}

// Asks for every saved file again, and for those that the release has added. Unless all of them come, nothing is kept.
// `page` is the homepage as already asked for.
async function fetchNextHome(page) {
  const cache = await caches.open(HOME_CACHE_NAME);
  const listed = (files) => files.map((file) => new URL(file, self.location.href)).filter((url) => url.href === homeKey() || isHomeFile(url)).map((url) => url.href);
  const held = new Set((await cache.keys()).map(({ url }) => url).filter((url) => !url.endsWith(HOME_VISITED.slice(1))));
  const home = await page;
  if (!(await usableHomeFile(homeKey(), home))) throw new Error("no homepage");
  // What the page cannot do without. The forest's files are added to only where they have been saved.
  const shell = new Set([...listed(HOME_SHELL), ...homeFilesNamed(await home.clone().text())]);
  const forest = listed(HOME_FOREST);
  const wanted = [...new Set([...held, ...shell, ...(forest.some((url) => held.has(url)) ? forest : [])])];
  const changed = [];
  const gone = [];
  const each = async () => {
    while (wanted.length) {
      const key = wanted.shift();
      const response = key === homeKey() ? home.clone() : await fetch(key, { cache: "no-cache" });
      // A file that the site no longer has goes with the rest. One of the shell's is never let go of like that.
      if ((response.status === 404 || response.status === 410) && !shell.has(key)) { if (held.has(key)) gone.push(key); continue; }
      if (!(await usableHomeFile(key, response))) throw new Error(`no ${key}`);
      const old = await cache.match(key, { ignoreVary: true });
      if (!old || !sameBytes(await old.arrayBuffer(), await response.clone().arrayBuffer())) changed.push([key, response]);
    }
  };
  // One that does not come ends it: there is no set without it, so no more are asked for.
  await Promise.all(Array.from({ length: PLACES_ASKED_AT_ONCE }, () => each().catch((error) => { wanted.length = 0; throw error; })));
  await writeHome(async () => {
    // A swap that is still being copied over is not thrown away.
    const old = await homeNext();
    if (old && (await old.match(HOME_NEXT_TAKEN))) return;
    await caches.delete(HOME_NEXT_NAME);
    if (!changed.length && !gone.length) return;
    const next = await caches.open(HOME_NEXT_NAME);
    for (const [key, response] of changed) await next.put(key, response);
    await next.put(HOME_NEXT_READY, new Response(JSON.stringify(gone)));
  });
}

// Cache first. Opening the homepage takes up the set fetched last time and fetches the next one behind. A file asked
// for by another page is refreshed by itself. Locally and on deploy previews the network comes first.
function homeResponse(event, key) {
  const fetchOne = async () => {
    const response = await fetch(event.request, { cache: "no-cache" });
    if (await usableHomeFile(key, response)) {
      const copy = response.clone();
      caches.open(HOME_CACHE_NAME).then((cache) => cache.put(key, copy)).catch(() => {});
    }
    return response;
  };
  const opening = key === homeKey() && !IS_DEV;
  const from = event.request.referrer ? new URL(event.request.referrer).pathname : "";
  const elsewhere = Boolean(from) && !HOME_PATHS.includes(from) && !from.startsWith(workerPath("./assets/home/"));
  const served = (opening ? writeHome(takeNextHome) : Promise.resolve()).then(async () => {
    const cached = await savedHomeFile(key);
    if (cached && !IS_DEV) {
      if (opening) {
        const page = fetch(event.request, { cache: "no-cache" });
        return { response: cached, behind: fetchNextHome(page) };
      }
      return { response: cached, behind: elsewhere ? fetchOne() : null };
    }
    try {
      return { response: await fetchOne() };
    } catch (error) {
      if (cached) return { response: cached };
      // Offline, a size of the herd's photograph that was never loaded is answered with one that was.
      if (/epping-longhorns-\d+\.webp$/.test(key)) {
        const cache = await caches.open(HOME_CACHE_NAME);
        const other = (await cache.keys()).find((request) => /epping-longhorns-\d+\.webp$/.test(request.url));
        if (other) return { response: await cache.match(other) };
      }
      throw error;
    }
  });
  event.waitUntil(served.then(({ behind }) => behind).catch(() => {}));
  return served.then(({ response }) => response);
}

// Saves what is not saved yet, a few at a time. Only the homepage's own files and the 3D map's pictures are taken, and
// one that does not come is left for next time.
async function saveHomeFiles(urls) {
  const wanted = [...new Set(urls.map((url) => new URL(url, self.location.href).href))].map((href) => new URL(href))
    .filter((url) => url.origin === self.location.origin
      && (url.href === homeKey() || isHomeFile(url) || url.pathname.startsWith(workerPath("./data/places-map/"))));
  const save = async (url) => {
    const places = isPlacesFile(url);
    const cache = await caches.open(places ? DATA_CACHE_NAME : HOME_CACHE_NAME);
    if (await cache.match(url.href, { ignoreVary: true })) return;
    const response = await fetch(url.href, { priority: "low" });
    if (places ? usablePlacesFile(response) : await usableHomeFile(url.href, response)) await cache.put(url.href, response);
  };
  await Promise.all(Array.from({ length: PLACES_ASKED_AT_ONCE }, async () => {
    while (wanted.length) await save(wanted.shift()).catch(() => {});
  }));
}

// Synthetic cache entry (never requested by the page) recording when the data cache was last
// checked against the network, and whether something has marked it stale. Lives in the data cache
// itself so it is created, migrated, and thrown away with the data it describes.
const DATA_SYNC_STATE_URL = "./__data-sync-state";
const DATA_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DATA_SYNC_CONCURRENCY = 6;
// One stalled request must not wedge the whole pass (and every later SYNC_DATA joining it).
// Two bounds: response headers must arrive promptly, while the whole file (body download and
// cache write included) gets a generous ceiling because the biggest data file is ~20 MB and six
// download in parallel on what may be a slow mobile link.
const DATA_SYNC_RESPONSE_TIMEOUT_MS = 30000;
const DATA_SYNC_FILE_TIMEOUT_MS = 5 * 60 * 1000;

function isDataSyncStateRequest(request) {
  const url = typeof request === "string" ? request : request && request.url;
  return Boolean(url && url.endsWith("__data-sync-state"));
}

// Returns only the URLs that are not already in this cache. Every app release bumps
// APP_CACHE_NAME, which re-runs install -- and install used to cache.addAll() the whole DATA_SHELL
// plus every opportunistic entry each time, re-downloading ~67 MB of unchanged GeoJSON on what
// should have been an instant reload for a returning user. The data cache survives app bumps
// (its own name only moves when the data does), so skipping what is already there makes an app
// release cost the app shell and nothing else.
async function missingFromCache(cache, urls) {
  const missing = [];
  for (const url of urls) {
    const hit = await cache.match(url);
    if (!hit) missing.push(url);
  }
  return missing;
}

const savingData = () => Boolean(self.navigator && self.navigator.connection && self.navigator.connection.saveData);

// The 3D Places map's pictures and town files that this device has are asked about as a release installs: its code reads
// numbers out of them. The old release still reads the data cache, so the answers wait in a cache of their own until this
// release takes over (takePlacesFiles). Unchanged ones cost a conditional request each, a few at a time. With data saving on,
// or on a connection that says it is slower than 4G, none is asked about.
const PLACES_NEXT_NAME = `forest-finds-places-next-${APP_CACHE_VERSION}`;
const PLACES_ASKED_AT_ONCE = 4;
const slowerThan4g = () => /2g|3g/.test((self.navigator && self.navigator.connection && self.navigator.connection.effectiveType) || "");
const isPlacesFile = (url) => new URL(url).pathname.includes("/data/places-map/");
const usablePlacesFile = (response) => response.ok && !response.redirected && !/^text\/html/i.test(response.headers.get("content-type") || "");
async function keptPlacesFiles(cache) { return (await cache.keys()).filter((request) => isPlacesFile(request.url)); }

// The 3D shapes' faces are a file for each town (data/places-map/shapes/). A device may have a town's sheets, and no file
// for them: it is new to the release. Those are fetched with the rest, so that the shapes still stand with no signal: the
// towns whose sheets are here, or all of them for someone who has saved all of the map. offline.json says whose is whose.
const isFacesFile = (url) => new URL(url).pathname.includes("/data/places-map/shapes/");
async function fetchNewFaces(next, held) {
  const has = new Set(held.map((url) => new URL(url).pathname));
  const here = (path) => has.has(new URL(`./${path}`, self.location.href).pathname);
  const saved = await savedForOffline();
  if (!saved && ![...has].some((path) => path.includes("/data/places-map/shaped/"))) return;
  const answer = await fetch("./data/places-map/offline.json", { cache: "no-cache" });
  if (!usablePlacesFile(answer)) return;
  const wanted = Object.entries((await answer.json()).faces || {}).filter(([file, sheets]) => !here(file) && (saved || sheets.some(here)));
  await Promise.all(wanted.map(async ([file]) => {
    const url = new URL(`./${file}`, self.location.href).href;
    const response = await fetch(url, { cache: "no-cache" });
    if (usablePlacesFile(response)) await next.put(url, response);
  }).map((one) => one.catch(() => {})));
}

async function refreshPlacesFiles() {
  if (!self.registration || !self.registration.active) return;
  // Opened even when nothing is asked: it is how activate knows that this is an update.
  const next = await caches.open(PLACES_NEXT_NAME);
  const cache = await caches.open(DATA_CACHE_NAME);
  const kept = await keptPlacesFiles(cache);
  const held = await placesFilesHeld();
  await next.put(PLACES_SEEN, new Response(JSON.stringify(held))).catch(() => {});
  if (savingData() || slowerThan4g()) return;
  const faces = fetchNewFaces(next, held).catch(() => {});
  const ask = async (request) => {
    const old = await cache.match(request);
    const response = await fetch(request.url, { headers: conditionalHeaders(old) });
    // Unchanged: only noted, so that taking over does not write the file again. A copy still marked as old loses its mark.
    if (response.status === 304) await next.put(request.url, old.headers.has(PLACES_OLD) ? unmarked(old, await old.arrayBuffer()) : new Response(null, { headers: { [PLACES_SAME]: "1" } }));
    else if (usablePlacesFile(response)) await next.put(request.url, response);
  };
  await Promise.all(Array.from({ length: PLACES_ASKED_AT_ONCE }, async () => {
    while (kept.length) await ask(kept.shift()).catch(() => {});
  }));
  await faces;
}

// As this release takes over, what was fetched for it replaces the old files. One that was not is kept, for no signal, and
// marked as old, so that it is asked about when it is next used (oldPlacesFile). The page's requests wait for this, so only
// new or changed copies are written, a few side by side. One that cannot be written (storage full) does not stop the rest.
const PLACES_OLD = "X-Forest-Finds-Old";
const PLACES_SAME = "X-Forest-Finds-Same";
function unmarked(response, body) {
  const headers = new Headers(response.headers);
  headers.delete(PLACES_OLD);
  return new Response(body, { status: response.status, headers });
}
function markedOld(response, body) {
  const headers = new Headers(response.headers);
  headers.set(PLACES_OLD, "1");
  return new Response(body, { status: response.status, headers });
}
// The new copy could not be written. The old one is taken out, which makes room, and put back marked as old; with no room even
// for that it stays out, so that it is never taken for current.
async function leaveAsOld(cache, request) {
  const old = await cache.match(request);
  if (!old) return;
  const marked = markedOld(old, await old.arrayBuffer());
  await cache.delete(request);
  await cache.put(request.url, marked);
}
// The 3D map's files that the device had as this release installed. One saved after that was fetched when this release
// was already out, so it is not old. Null where that was never written down: then all are taken to have been there.
const PLACES_SEEN = "./__places-seen";
async function placesFilesHeld() {
  const names = (await caches.keys()).filter((name) => /^forest-finds-(dev-)?data-/.test(name));
  const held = await Promise.all(names.map(async (name) => keptPlacesFiles(await caches.open(name))));
  return [...new Set(held.flat().map((request) => request.url))];
}
async function placesSeen() {
  if (!(await caches.keys()).includes(PLACES_NEXT_NAME)) return null;
  const saved = await (await caches.open(PLACES_NEXT_NAME)).match(PLACES_SEEN);
  return saved ? new Set(await saved.json()) : null;
}
async function takePlacesFiles() {
  if (!(await caches.keys()).includes(PLACES_NEXT_NAME)) return;
  const [next, cache] = await Promise.all([caches.open(PLACES_NEXT_NAME), caches.open(DATA_CACHE_NAME)]);
  const seen = await placesSeen();
  const kept = await keptPlacesFiles(cache);
  const take = async (request) => {
    let file = await next.match(request.url);
    if (file?.headers.has(PLACES_SAME)) return;
    if (!file) {
      // Saved while this release waited, so it is not old.
      if (seen && !seen.has(new URL(request.url, self.location.href).href)) return;
      const old = await cache.match(request);
      if (old.headers.has(PLACES_OLD)) return;
      file = markedOld(old, await old.arrayBuffer());
    }
    await cache.put(request.url, file);
    await next.delete(request.url);
  };
  await Promise.all(Array.from({ length: PLACES_ASKED_AT_ONCE }, async () => {
    while (kept.length) {
      const request = kept.shift();
      await take(request).catch(() => leaveAsOld(cache, request)).catch(() => {});
    }
  }));
  // Face files that are new to this release: the device had none, so there is nothing to replace.
  for (const request of (await next.keys()).filter(({ url }) => isFacesFile(new URL(url, self.location.href)))) {
    if (!(await cache.match(request))) await cache.put(request.url, await next.match(request)).catch(() => {});
  }
}

// What the old worker saved while this release waited went into its own data cache, which is about to go: it is moved
// over, with nothing downloaded.
async function carryData() {
  const names = (await caches.keys()).filter((key) => key !== DATA_CACHE_NAME && /^forest-finds-(dev-)?data-/.test(key));
  if (!names.length) return;
  const cache = await caches.open(DATA_CACHE_NAME);
  const seen = await placesSeen();
  // The two lists are compared, not each file looked up: every request of the page is waiting for this.
  const held = new Set((await cache.keys()).map((request) => request.url));
  for (const name of names) {
    const old = await caches.open(name);
    for (const request of await old.keys()) {
      if (isDataSyncStateRequest(request) || held.has(request.url)) continue;
      try {
        const file = await old.match(request);
        // A 3D map file is old where it was here at install, or where that was never written down. The flat map's never is.
        const url = new URL(request.url, self.location.href);
        const stale = isPlacesFile(url) && (!seen || seen.has(url.href));
        await cache.put(request, stale ? markedOld(file, await file.arrayBuffer()) : file);
        held.add(request.url);
        await old.delete(request);
      } catch (error) {}
    }
  }
}

// The whole of an answer's body, read before it is kept or handed on: one that breaks off half way rejects here, while the old
// copy can still be given.
async function wholeResponse(response) {
  return new Response(await response.arrayBuffer(), { status: response.status, headers: response.headers });
}

// A marked file that is used: the server is asked, on a good connection. No whole answer soon, or none, and the old one is used.
async function oldPlacesFile(cache, request, old) {
  if (slowerThan4g() || (savingData() && !(await cache.match(SAVED_MARK)))) return old;
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), GENERATED_PAGE_TIMEOUT_MS);
  try {
    const response = await fetch(request.url, { headers: conditionalHeaders(old), signal: stop.signal });
    if (response.status === 304) {
      const same = unmarked(old, await old.arrayBuffer());
      await cache.put(request.url, same.clone()).catch(() => {});
      return same;
    }
    if (!usablePlacesFile(response)) return old;
    const whole = await wholeResponse(response);
    await cache.put(request.url, whole.clone()).catch(() => {});
    return whole;
  } catch (error) {
    return old;
  } finally {
    clearTimeout(late);
  }
}

// The 3D map's engine asked for by a page of an older release than this one, with no copy kept: the server has only the
// newest, which that page cannot run and which would be kept under the old address.
function olderOptionalCode(url) {
  const asked = /^v(\d+)$/.exec(url.searchParams.get("v") || "");
  const own = /v(\d+)$/.exec(APP_CACHE_VERSION);
  return Boolean(asked && own && Number(asked[1]) < Number(own[1])) && OPTIONAL_CODE.some((file) => url.pathname.endsWith(file.slice(1)));
}

// The optional files an earlier release on this device had saved and this one has not: this release's address for each,
// with the old copy, read out of the old cache because that may be deleted before the download is done.
async function wantedOptionalCode() {
  const cache = await caches.open(APP_CACHE_NAME);
  const earlier = (await caches.keys()).filter((name) => name !== APP_CACHE_NAME && /^forest-finds-app-/.test(name));
  const wanted = [];
  // Saving data, only for someone who saved the 3D map for offline: then it is asked about, which costs little.
  if (savingData() && !(await savedForOffline())) return wanted;
  for (const file of OPTIONAL_CODE) {
    const url = withRelease(file);
    if (await cache.match(url)) continue;
    const { pathname } = new URL(file, self.location.href);
    for (const name of earlier) {
      const old = await caches.open(name);
      const request = (await old.keys()).find((key) => new URL(key.url).pathname === pathname);
      const saved = request && (await old.match(request));
      if (!saved) continue;
      wanted.push({ url, saved: new Response(await saved.arrayBuffer(), { status: saved.status, headers: saved.headers }) });
      break;
    }
  }
  return wanted;
}

// Left in the app cache once the engine has been saved for offline, and carried from release to release.
const SAVED_MARK = "./__places-saved";
async function savedForOffline() {
  for (const name of (await caches.keys()).filter((key) => /^forest-finds-app-/.test(key))) {
    if (await (await caches.open(name)).match(SAVED_MARK)) return true;
  }
  return false;
}
async function keepSavedMark() {
  if (await savedForOffline()) await (await caches.open(APP_CACHE_NAME)).put(SAVED_MARK, new Response("1"));
}

// As this release takes over, a copy that did not come at install, or was saved while it waited, goes under this
// release's address with nothing downloaded, marked so that it is asked about when next used.
async function carryCode(wanted) {
  const cache = await caches.open(APP_CACHE_NAME);
  for (const { url, saved } of wanted) {
    try {
      if (!(await cache.match(url))) await cache.put(url, markedOld(saved, await saved.clone().arrayBuffer()));
    } catch (error) {}
  }
}

// This release's copy of each of them, so its screen still works offline after the update. An unchanged file costs one
// conditional request. With no signal the file is simply absent, and is downloaded when its screen next opens. A
// download that is already on its way is joined, not started again.
let optionalCodeInFlight = null;
function keepOptionalCode(wanted) {
  optionalCodeInFlight = optionalCodeInFlight || caches.open(APP_CACHE_NAME).then((cache) => Promise.all(
    wanted.map(async ({ url, saved }) => {
      const response = await fetch(url, { headers: conditionalHeaders(saved) });
      if (response.status === 304) await cache.put(url, saved);
      else if (response.ok && !signInPageForCode(new URL(url, self.location.href), response)) await cache.put(url, response);
    }).map((download) => download.catch(() => {}))
  )).finally(() => { optionalCodeInFlight = null; });
  return optionalCodeInFlight;
}

// A captive portal answers 200 with its sign-in page for any address. Kept as a script, that would break its screen.
function signInPageForCode(url, response) {
  return /\.js$/i.test(url.pathname) && /^text\/html/i.test(response.headers.get("content-type") || "");
}

async function readDataSyncState(cache) {
  try {
    const stored = await cache.match(DATA_SYNC_STATE_URL);
    if (!stored) return {};
    return await stored.json();
  } catch (error) {
    return {};
  }
}

async function writeDataSyncState(cache, patch) {
  const next = Object.assign(await readDataSyncState(cache), patch);
  await cache.put(
    DATA_SYNC_STATE_URL,
    new Response(JSON.stringify(next), { headers: { "Content-Type": "application/json" } })
  );
}

// The badge sizes this device told us it needs: from this data cache, else from an older data cache
// (an app or data release must keep what the page last said until the page says it again).
async function readBadgeSizes(cache) {
  const own = normaliseBadgeSizes((await readDataSyncState(cache)).badgeSizes);
  if (own) return own;
  for (const name of (await caches.keys()).filter((key) => key !== DATA_CACHE_NAME && /^forest-finds-(dev-)?data-/.test(key))) {
    const older = normaliseBadgeSizes((await readDataSyncState(await caches.open(name))).badgeSizes);
    if (older) return older;
  }
  return null;
}

// When DATA_CACHE_NAME moves, carry the previous cache's bodies into the new one instead of
// letting activate drop them and install re-download everything. The user keeps a working offline
// map for the whole of the upgrade, and the actual refresh happens later, off the critical path,
// through syncData() below -- which the staleSince stamp forces on the next boot.
async function adoptPreviousDataCache(cache) {
  const keys = await caches.keys();
  const previous = keys.filter((key) => key !== DATA_CACHE_NAME && /^forest-finds-(dev-)?data-/.test(key));
  let adopted = 0;

  for (const name of previous) {
    const old = await caches.open(name);
    // The flat map's data first, so that where the phone is full it is the 3D map's files that are left behind.
    const held = [...(await old.keys())].sort((a, b) => isPlacesFile(new URL(a.url, self.location.href)) - isPlacesFile(new URL(b.url, self.location.href)));
    for (const request of held) {
      if (isDataSyncStateRequest(request)) continue;
      if (await cache.match(request)) continue;
      const response = await old.match(request);
      if (!response) continue;
      try {
        await cache.put(request, response);
        adopted += 1;
      } catch (error) {
        // No room for a file of the 3D map: it stays where it is, for activate to move, and the release installs all the
        // same. Anything else fails the install, so that the old release stays, with all of its data.
        if (error?.name !== "QuotaExceededError" || !isPlacesFile(new URL(request.url, self.location.href))) throw error;
      }
    }
  }

  // The sizes the page last said it needs travel with the bodies, or the next sync would fetch every size.
  const badgeSizes = await readBadgeSizes(cache);
  if (adopted > 0) await writeDataSyncState(cache, badgeSizes ? { staleSince: Date.now(), badgeSizes } : { staleSince: Date.now() }).catch(() => {});
  else if (badgeSizes && !normaliseBadgeSizes((await readDataSyncState(cache)).badgeSizes)) await writeDataSyncState(cache, { badgeSizes }).catch(() => {});
  return adopted;
}

self.addEventListener("install", (event) => {
  // Block install on critical app shell
  const appReady = caches
    .open(APP_CACHE_NAME)
    .then(async (cache) => {
      const missing = await missingFromCache(cache, APP_SHELL);
      // Asked first, so that where the app is not to be had (the alpha gate) nothing else of it is downloaded.
      // A redirect (the gate sending a stranger to the homepage) is not the app, and must not be saved as it.
      const page = missing.includes("./app.html") ? await fetch("./app.html") : null;
      if (page && (!page.ok || page.redirected)) throw new Error("app.html did not arrive as itself");
      const files = missing.filter((url) => url !== "./app.html");
      if (files.length > 0) await cache.addAll(files);
      if (page) await cache.put("./app.html", page);
    });
    // Deliberately leave this worker waiting. The page only activates a fully downloaded worker
    // after the person asks for the update, so an interrupted release can never replace the
    // currently working offline shell.

  // Block install on critical data shell -- inheriting whatever a previous data cache already
  // holds first, so only genuinely absent files are fetched.
  const dataReady = caches
    .open(DATA_CACHE_NAME)
    .then(async (cache) => {
      await adoptPreviousDataCache(cache);
      // Town badge derivatives (RESPONSIVE_BADGE_URLS) are optional. They are in DATA_CACHE_OPPORTUNISTIC, fired
      // un-awaited after install's shell work, and syncData prioritises them, so a slow network or one
      // missing image cannot fail or stall install.
      // A visitor's very first install (no older worker in this registration) has nothing to adopt, and
      // the page that registered this worker is already downloading the same map files itself
      // (js/loader.js hands each one to this cache as it lands). Fetching them here as well downloaded
      // the whole map twice on a first visit, ~90 MB of JSON. The data sync the page asks for once its
      // own downloads have landed fills in anything it did not fetch. Whether the cache is empty is no
      // test of this: the page's first hand-overs can land before install gets here.
      if (!self.registration || !self.registration.active) return;
      const missing = await missingFromCache(cache, DATA_SHELL);
      // A visitor who has only been to the homepage has a worker and no map data: an update must not download it.
      if (missing.length === DATA_SHELL.length && await (await caches.open(HOME_CACHE_NAME)).match(HOME_VISITED)) return;
      if (missing.length > 0) await cache.addAll(missing);

      // Pre-cache optional data in the background, again only what is missing. These files are not
      // part of install's critical path because the app can render without them.
      const wantedUrls = new Set(neededDataUrls((await readBadgeSizes(cache)) || INSTALL_DEFAULT_BADGE_SIZES));
      missingFromCache(cache, DATA_CACHE_OPPORTUNISTIC.filter((url) => wantedUrls.has(url))).then((optional) => {
        optional.forEach((url) => cache.add(url).catch(() => {}));
      });
    });

  // Then the optional code. The old release is still serving the page, so waiting holds nothing up, and it keeps this
  // worker running until the download is done. One that fails or stalls does not fail the install.
  // The homepage's shell, after the app's. One file that does not come does not fail the install.
  const homeReady = appReady.then(() => saveHomeFiles(HOME_SHELL)).catch(() => {});

  event.waitUntil(Promise.all([appReady, dataReady, homeReady]).then(() => Promise.race([
    Promise.all([wantedOptionalCode().then(keepOptionalCode).catch(() => {}), refreshPlacesFiles().catch(() => {})]),
    new Promise((resolve) => setTimeout(resolve, OPTIONAL_CODE_WAIT_MS)),
  ])));
});

self.addEventListener("activate", (event) => {
  // Every request the page makes waits for this, so it downloads nothing: it moves the 3D map's files over and deletes
  // caches. What install could not fetch is looked up before the cache that says it was wanted goes, and asked for once
  // more when the new release is serving.
  event.waitUntil(
    takePlacesFiles().catch(() => {}).then(() => carryData()).catch(() => {}).then(() => keepSavedMark()).catch(() => {}).then(() => wantedOptionalCode()).catch(() => []).then(async (wanted) => {
      await carryCode(wanted).catch(() => {});
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => ![APP_CACHE_NAME, DATA_CACHE_NAME, COMMUNITY_CACHE_NAME, PAGES_CACHE_NAME, HOME_CACHE_NAME, HOME_NEXT_NAME].includes(key))
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
      if (wanted.length > 0) keepOptionalCode(wanted);
    })
  );
});

// Builds the conditional headers for revalidating one cached entry. Leaning on the browser's own
// HTTP cache (`cache: "no-cache"`) is not enough here: the two largest datasets (local-roads and
// local-paths, ~34 MB together) exceed Chromium's per-entry disk-cache limit, so it holds no
// validator for them and silently re-downloads both in full on every sync. Sending the validator
// we already hold in Cache Storage makes the revalidation work for every entry regardless of size.
function conditionalHeaders(cached) {
  const headers = new Headers();
  if (!cached) return headers;
  const etag = cached.headers.get("ETag");
  const modified = cached.headers.get("Last-Modified");
  if (etag) headers.set("If-None-Match", etag);
  else if (modified) headers.set("If-Modified-Since", modified);
  return headers;
}

// A server that honours the conditional request answers 304 and we never see a body. One that
// ignores it sends the whole file back, so compare validators before writing anything.
function responseChanged(cached, fresh) {
  const etag = fresh.headers.get("ETag");
  if (etag) return etag !== cached.headers.get("ETag");
  const modified = fresh.headers.get("Last-Modified");
  if (modified) return modified !== cached.headers.get("Last-Modified");
  const length = fresh.headers.get("Content-Length");
  if (length) return length !== cached.headers.get("Content-Length");
  return true;
}

// A copy the cache took in the last few minutes (the page hands over what it just downloaded on a first visit, and the
// worker caches what passes through it) was fetched from the network a moment ago: asking the server again whether it
// changed is a second request for nothing. Only a forced sync (Refresh) revalidates such a copy.
const DATA_SYNC_FRESH_MS = 5 * 60 * 1000;
function cachedCopyIsFresh(cached) {
  const stamp = Date.parse(cached && cached.headers.get("Date"));
  return Number.isFinite(stamp) && Math.abs(Date.now() - stamp) < DATA_SYNC_FRESH_MS;
}

const isListedDataUrl = (url) => ALL_DATA_URLS.some((listed) => absoluteWorkerUrl(listed) === url);

let dataSyncInFlight = null;

// Background freshness pass. The production fetch handler below is cache-first, so on its own it
// would serve the same map data forever; this is what eventually replaces it, without any page
// load ever waiting on the network. The client asks for it once the map is up
// (requestBackgroundDataSync in js/nav.js). Each entry is revalidated conditionally, so an
// unchanged file costs a 304 and no bytes; only entries whose validators moved are written back.
async function syncData({ force = false, badgeSizes = null } = {}) {
  if (dataSyncInFlight) return dataSyncInFlight;

  dataSyncInFlight = (async () => {
    const cache = await caches.open(DATA_CACHE_NAME);
    const syncState = await readDataSyncState(cache);
    const told = normaliseBadgeSizes(badgeSizes);
    const known = normaliseBadgeSizes(syncState.badgeSizes);
    const sizesChanged = Boolean(told) && JSON.stringify(told) !== JSON.stringify(known);
    if (sizesChanged) await writeDataSyncState(cache, { badgeSizes: told });
    const sizes = told || (await readBadgeSizes(cache));
    const due =
      force ||
      sizesChanged ||
      syncState.staleSince != null ||
      !syncState.lastSyncAt ||
      Date.now() - syncState.lastSyncAt >= DATA_SYNC_INTERVAL_MS;
    if (!due) return { ran: false, changed: 0 };

    const cachedRequests = (await cache.keys()).filter((request) => !isDataSyncStateRequest(request));
    const cachedUrls = new Set(cachedRequests.map((request) => request.url));
    const missingUrls = neededDataUrls(sizes).filter((url) => {
      const absolute = new URL(url, self.location.href).href;
      return !cachedUrls.has(absolute);
    });
    // Missing guide photos first (21 small files a walker needs offline), then revalidate what is cached, then
    // fill in the other missing files, which include the large map data.
    const isPriorityImage = (url) => GUIDE_PHOTO_URLS.includes(url) || BADGE_URL_SET.has(url);
    const requests = [
      ...missingUrls.filter(isPriorityImage),
      ...cachedRequests,
      ...missingUrls.filter((url) => !isPriorityImage(url)),
    ];
    let next = 0;
    let changed = 0;
    let failed = 0;

    const worker = async () => {
      while (next < requests.length) {
        const request = requests[next];
        next += 1;
        const requestUrl = typeof request === "string" ? new URL(request, self.location.href).href : request.url;
        // One that a page is downloading is waited for and not asked for twice. A download that stalls is waited for no
        // longer than a file may take, and then the file is asked for here.
        const pageFirst = typeof request === "string" && pageRequests.get(requestUrl);
        if (pageFirst) {
          let waited;
          await Promise.race([pageFirst, new Promise((resolve) => { waited = setTimeout(resolve, DATA_SYNC_FILE_TIMEOUT_MS); })]);
          clearTimeout(waited);
          if (await cache.match(requestUrl)) continue;
        }
        const controller = new AbortController();
        let responseTimer;
        let fileTimer;
        const deadline = new Promise((_, reject) => {
          const expire = (message) => () => {
            controller.abort();
            reject(new Error(message));
          };
          responseTimer = setTimeout(expire("data sync response timed out"), DATA_SYNC_RESPONSE_TIMEOUT_MS);
          fileTimer = setTimeout(expire("data sync file timed out"), DATA_SYNC_FILE_TIMEOUT_MS);
        });
        // syncOne only reports its outcome; the counters are touched below, after the race, so an
        // abandoned (timed-out) file that finishes late cannot change them.
        const syncOne = async () => {
          const cached = await cache.match(request);
          // A file not held yet is downloaded where a page that asks for it meanwhile can have the same download.
          const share = cached ? () => {} : shareDownload(requestUrl);
          try {
          if (!force && syncState.staleSince == null && cachedCopyIsFresh(cached)) { clearTimeout(responseTimer); return "unchanged"; }
          // "no-store" keeps the browser's HTTP cache out of it entirely — the conditional
          // headers above are the whole mechanism, so a 304 here really did cost no bytes.
          const fresh = await fetch(requestUrl, {
            cache: "no-store",
            headers: conditionalHeaders(cached),
            signal: controller.signal,
          });
          clearTimeout(responseTimer);
          share(fresh);
          if (fresh.status === 304) return "unchanged";
          // A file the site no longer has, and this release no longer lists, is forgotten rather than
          // asked for again on every pass (which would leave the sync incomplete for good).
          if ((fresh.status === 404 || fresh.status === 410) && !isListedDataUrl(requestUrl)) {
            await cache.delete(request);
            return "unchanged";
          }
          if (!fresh.ok) return "failed";
          if (cached && !responseChanged(cached, fresh)) return "unchanged";
          // The deadline aborted this file and counted it failed; a fetch that ignored the abort
          // must not replace the cached copy afterwards.
          if (controller.signal.aborted) return "failed";
          await cache.put(request, fresh.clone());
          // Only a replaced copy is new to the person. A file the cache never held (a tree chunk
          // they have not walked near yet, say) was never on their map, so filling it in is not
          // "new map data" and must not raise the restart banner -- it used to, on every partial
          // pass, which brought the banner back after each restart until the cache was complete.
          return cached ? "changed" : "unchanged";
          } finally {
            share();
          }
        };
        const work = syncOne();
        work.catch(() => {});
        try {
          // The race also covers the body read inside cache.put, which the abort alone may not.
          const outcome = await Promise.race([work, deadline]);
          if (outcome === "changed") changed += 1;
          else if (outcome === "failed") failed += 1;
        } catch (error) {
          failed += 1;
          // Offline, timed out, or one file the server no longer serves -- keep the cached copy either way.
        } finally {
          clearTimeout(responseTimer);
          clearTimeout(fileTimer);
          deadline.catch(() => {});
        }
      }
    };

    await Promise.all(Array.from({ length: DATA_SYNC_CONCURRENCY }, worker));

    // Only record a pass that actually reached the network. Stamping a wholly failed sweep (the
    // connection dropped mid-walk, say) would push the real check six hours out and quietly clear
    // the staleSince flag that a just-migrated cache depends on.
    if (requests.length > 0 && failed === requests.length) {
      return { ran: false, changed: 0, failed, complete: false };
    }

    // A partial pass is useful, but must remain due so a transient outage does not suppress the
    // next repair attempt for six hours. The cached entries remain the source of truth either way.
    await writeDataSyncState(cache, failed > 0
      ? { staleSince: syncState.staleSince || Date.now() }
      : { lastSyncAt: Date.now(), staleSince: null });
    return { ran: true, changed, failed, complete: failed === 0 };
  })().finally(() => {
    dataSyncInFlight = null;
  });

  return dataSyncInFlight;
}

// How much of what this device needs offline is in this worker's own caches (never what a page happened to
// load): the app shell in the app cache, the data in the data cache. The page shows it in Settings.
const absoluteUrls = new Map();
function absoluteWorkerUrl(url) {
  let absolute = absoluteUrls.get(url);
  if (absolute === undefined) {
    absolute = new URL(url, self.location.href).href;
    absoluteUrls.set(url, absolute);
  }
  return absolute;
}

async function saveStatus(badgeSizes) {
  const [appCache, dataCache] = await Promise.all([caches.open(APP_CACHE_NAME), caches.open(DATA_CACHE_NAME)]);
  const sizes = normaliseBadgeSizes(badgeSizes) || (await readBadgeSizes(dataCache));
  const held = async (cache) => new Set((await cache.keys()).map((request) => request.url));
  const [inApp, inData] = await Promise.all([held(appCache), held(dataCache)]);
  const abs = absoluteWorkerUrl;
  const appUrls = [...new Set(APP_SHELL)];
  const dataUrls = neededDataUrls(sizes);
  const cached = appUrls.filter((url) => inApp.has(abs(url))).length + dataUrls.filter((url) => inData.has(abs(url))).length;
  const total = appUrls.length + dataUrls.length;
  return { type: "SAVE_STATUS", cached, total, complete: cached === total };
}

async function notifyDataUpdated(changed) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  clients.forEach((client) => client.postMessage({ type: "DATA_UPDATED", changed }));
}

async function communityResponseChanged(cached, fresh) {
  if (!cached) return true;
  const [cachedText, freshText] = await Promise.all([cached.clone().text(), fresh.clone().text()]);
  return cachedText !== freshText;
}

async function notifyCommunityUpdated(data) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  clients.forEach((client) => client.postMessage({ type: "COMMUNITY_UPDATED", data }));
}

self.addEventListener("message", (event) => {
  // The page asks which release a waiting worker carries, because browsers only compare sw.js
  // bytes and so can leave a worker of the already-running release waiting.
  if (event.data?.type === "VERSION") {
    const reply = { type: "VERSION", requestId: event.data.requestId || null, version: APP_CACHE_VERSION };
    const target = event.ports?.[0] || event.source;
    if (target) target.postMessage(reply);
    return;
  }

  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }

  if (event.data?.type === "SAVE_STATUS") {
    event.waitUntil(
      saveStatus(event.data.badgeSizes)
        .then((status) => { if (event.source) event.source.postMessage(status); })
        .catch(() => {})
    );
    return;
  }

  // One file of the 3D map, or of the data it goes by, to be kept for when there is no signal (js/places-map-offline.js).
  if (event.data?.type === "SAVE_FILE") {
    const [port] = event.ports || [];
    event.waitUntil(saveFile(event.data.url, port, event.data.base === true).then((answer) => port && port.postMessage(answer)));
    return;
  }

  // The homepage is idle: what it has loaded, and what its 3D forest reads where it draws one, is kept for no signal.
  if (event.data?.type === "FILL_HOME") {
    const { urls = [], forest, ground } = event.data;
    const more = forest ? [...HOME_FOREST, `./data/places-map/ground/${ground === "phone" ? "phone" : "wide"}.webp`] : [];
    event.waitUntil(caches.open(HOME_CACHE_NAME).then((cache) => cache.put(HOME_VISITED, new Response("1")))
      .then(() => saveHomeFiles([...HOME_SHELL, LONGHORNS, ...urls, ...more])).catch(() => {}));
    return;
  }

  if (event.data?.type === "SYNC_DATA") {
    event.waitUntil(
      syncData({ force: event.data.force === true, badgeSizes: event.data.badgeSizes })
        .then(async (result) => {
          if (result.ran && result.changed > 0) await notifyDataUpdated(result.changed);
          if (event.source) {
            event.source.postMessage({
              type: "DATA_SYNC_COMPLETE",
              requestId: event.data.requestId || null,
              ok: result.complete === true,
              changed: result.changed || 0,
              failed: result.failed || 0,
            });
          }
          // Finished (or gave up): tell the asking page how much of the map is now saved.
          try {
            if (event.source) event.source.postMessage({ ...(await saveStatus(event.data.badgeSizes)), syncFinished: true });
          } catch (error) {}
        })
        .catch(() => {
          if (event.source) {
            event.source.postMessage({
              type: "DATA_SYNC_COMPLETE",
              requestId: event.data.requestId || null,
              ok: false,
              changed: 0,
              failed: 1,
            });
          }
        })
    );
  }
});

self.addEventListener("fetch", (event) => {
  const requestUrl = new URL(event.request.url);

  // Marketing ships independently: its files are kept in a cache of their own, never the app's (homeResponse).
  if (isHomeFile(requestUrl)) {
    if (event.request.method === "GET") event.respondWith(homeResponse(event, requestUrl.href));
    return;
  }

  // The community overlay is served stale-while-revalidate from its own cache: instant (and
  // available offline) from the last copy, refreshed from the network in the background. The
  // per-user score query (?me=) is not cached.
  if (
    requestUrl.origin === self.location.origin &&
    requestUrl.pathname === COMMUNITY_OVERLAY_PATH &&
    !requestUrl.search &&
    event.request.method === "GET"
  ) {
    event.respondWith(
      caches.open(COMMUNITY_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(event.request);
        const fromNetwork = fetch(event.request).then(async (response) => {
          if (!response.ok) return response;
          // A good network response must reach the page even if bookkeeping fails (cache quota
          // exceeded, notify error), so none of these steps may reject the returned promise.
          try {
            const changed = !cached || await communityResponseChanged(cached, response);
            const data = await response.clone().json().catch(() => null);
            await cache.put(event.request, response.clone());
            if (changed && data) await notifyCommunityUpdated(data);
          } catch (error) {
            // Serve the network copy regardless.
          }
          return response;
        });
        if (cached) {
          fromNetwork.catch(() => {});
          return cached;
        }
        return fromNetwork;
      })
    );
    return;
  }

  // Always bypass cache for API and admin requests
  if (
    requestUrl.origin === self.location.origin &&
    (requestUrl.pathname.startsWith("/api/") || requestUrl.pathname.startsWith("/.netlify/functions/"))
  ) {
    event.respondWith(fetch(event.request));
    return;
  }

  if (event.request.method !== "GET") return;

  // Always bypass cache for admin pages
  if (requestUrl.pathname === "/admin" || requestUrl.pathname === "/admin.html") {
    event.respondWith(fetch(event.request));
    return;
  }

  // Navigation requests (full page loads) — serve the cached shell straight away. This used to be
  // network-first, which meant every reload, however warm the cache, blocked on a ~290 KB app.html
  // round trip before a single pixel appeared; on a phone in the forest that is the difference
  // between "instant" and "loading". Staleness is still bounded: the browser re-checks sw.js on
  // every navigation, and a release bumps APP_CACHE_NAME, so a new worker installs, caches the new
  // shell, and claims the page (setupPwa in js/nav.js then surfaces the update). Locally the dev
  // server is the source of truth, so IS_DEV keeps navigation network-first there.
  //
  // The cached app.html is never overwritten from the network in production. It used to be, which
  // put the next release's page into this release's cache while its scripts stayed at this
  // release: a script the new page added or moved was then fetched new beside old ones, the
  // classic scripts redeclared each other's globals, and the app failed to boot -- leaving nothing
  // running to offer the waiting update. app.html is part of APP_SHELL, so each release's install
  // caches the page that matches its own scripts.
  //
  // Only the app's own routes are answered from the app shell. This handler used to answer
  // EVERY navigation with the cached app, which after the alpha URL split would have served
  // the app to anyone navigating to the marketing homepage at / -- making the homepage
  // invisible to every returning visitor. See spec/spec-alpha-access.md.
  if (event.request.mode === "navigate") {
    // A trail sign's address redirects as netlify.toml does, answered here so a scan in the forest works without signal.
    const sign = /^\/sign\/([a-z0-9-]+)\/?$/.exec(requestUrl.pathname);
    if (sign && requestUrl.origin === self.location.origin) {
      event.respondWith(Response.redirect(`${self.location.origin}/walks/${sign[1]}?from=sign`, 302));
      return;
    }
    if (requestUrl.origin === self.location.origin && HOME_PATHS.includes(requestUrl.pathname)) {
      event.respondWith(homeResponse(event, homeKey()));
      return;
    }
    if (!isAppNavigation(requestUrl.pathname)) return;
    // This worker's own release's shell only -- never a waiting release's page beside these scripts.
    const cachedShell = () => caches.open(APP_CACHE_NAME).then((cache) => cache.match("./app.html"));

    // A /nearby/<slug>/, /find/<slug>/ or /plaques/<slug>/ page's own HTML is never written into the shared
    // "./app.html" cache slot (see isGeneratedPageNavigation's comment above) -- it's fetched
    // network-first instead, so an online visitor always gets that page's real, specific content
    // rather than whatever happened to be cached, and only falls back to the generic shell if the
    // network truly isn't available.
    //
    // A network that neither answers nor fails (a captive portal, one bar of signal) would leave
    // that fetch pending, so a visitor with a warm cache would see nothing at all. The fetch is
    // raced against GENERATED_PAGE_TIMEOUT_MS: past it the cached shell is shown (the app reads the
    // address and opens the right screen), and the slow request is left to finish unused. With no
    // cached shell there is nothing to show instead, so the network is still waited for.
    if (isGeneratedPageNavigation(requestUrl.pathname)) {
      event.respondWith(generatedPageResponse(event.request, cachedShell));
      return;
    }

    if (IS_DEV) {
      event.respondWith(
        fetch(event.request)
          .then((response) => {
            if (response && response.ok && !response.redirected) {
              const copy = response.clone();
              caches.open(APP_CACHE_NAME).then((cache) => cache.put("./app.html", copy));
            }
            return response;
          })
          .catch(cachedShell)
      );
      return;
    }

    // A waiting release is applied on this navigation (applyWaitingUpdate), so the page that opens is
    // the new release's: the network page when it answers, this release's shell when it does not.
    if (self.registration && self.registration.waiting) {
      event.respondWith(generatedPageResponse(event.request, cachedShell));
      return;
    }

    event.respondWith(cachedShell().then((cached) => cached || fetch(event.request)));
    return;
  }

  // The owner's sizes and places for the 3D map's buildings are edited by hand, so an edit shows on the next load with no
  // new release: asked of the network first, and the saved copy used when that does not answer well or soon (freshBuildings).
  if (requestUrl.pathname.endsWith("/data/places-map/buildings.json")) {
    event.respondWith(freshBuildings(event, BUILDINGS_WAIT_MS));
    return;
  }
  // The list of the 3D map's files (js/places-map-offline.js) changes with a release or an edit of that file. The saved one
  // is not given early: a list from before a release would miss its new files, and they would be taken to be saved.
  if (requestUrl.pathname.endsWith("/data/places-map/offline.json")) {
    event.respondWith(freshBuildings(event));
    return;
  }

  // Determine which cache to use based on request type
  let cacheName;
  if (isAppCodePath(requestUrl.pathname) || isAppFont(requestUrl)) {
    cacheName = APP_CACHE_NAME;
  } else if (isDataPath(requestUrl.pathname)) {
    cacheName = DATA_CACHE_NAME;
  } else {
    return;
  }

  const joins = savable(requestUrl);

  if (IS_DEV) {
    // Always prefer the network locally so edits show up on refresh
    // Cache is kept as an offline fallback only
    const fromNetwork = () => {
      const arrived = joins ? onItsWay(pageRequests, event.request.url) : () => {};
      return fetch(event.request)
        .then((response) => {
          // Only a successful answer is kept: a 404 or 5xx stored here would be served offline later.
          if (response.ok) {
            const copy = response.clone();
            caches.open(cacheName).then((cache) => cache.put(event.request, copy)).finally(arrived);
          } else arrived();
          return response;
        })
        .catch(async (error) => {
          arrived();
          return (await caches.match(event.request)) || cachedPictureFallback(await caches.open(cacheName), requestUrl, error);
        });
    };
    event.respondWith(saves.has(event.request.url)
      ? caches.open(cacheName).then((cache) => fromItsWay(cache, event.request)).then((came) => came || fromNetwork())
      : fromNetwork());
    return;
  }

  // Read from this worker's own cache only. caches.match() searches every cache, including a
  // waiting release's, so an older worker could hand out a newer release's file beside its own.
  event.respondWith(
    caches.open(cacheName).then(async (cache) => {
      const cached = (await cache.match(event.request))
        || (cacheName === APP_CACHE_NAME ? await otherReleaseMatch(event.request, requestUrl) : undefined);
      if (cached) {
        if (!cached.headers.has(PLACES_OLD)) return cached;
        const renewed = await fromItsWay(cache, event.request);
        return renewed && !renewed.headers.has(PLACES_OLD) ? renewed : oldPlacesFile(cache, event.request, cached);
      }
      // The page shows the 2D map.
      if (cacheName === APP_CACHE_NAME && olderOptionalCode(requestUrl)) return Response.error();
      const came = (await fromItsWay(cache, event.request)) || (await fromSync(event.request.url));
      if (came) return came;
      const arrived = joins ? onItsWay(pageRequests, event.request.url) : () => {};
      return fetch(event.request).then((response) => {
        // A failed response goes to the page as it is but is never stored as the file's body.
        // An icon is only kept when it really is an image: a 200 HTML error page cached under a .png
        // path would leave the icon blank on every later visit.
        const type = response.headers.get("content-type") || "";
        const badIcon = /\/data\/(?:icons|places-map)\/[^?]*\.(png|webp|svg|jpg)$/i.test(requestUrl.pathname) && !/^image\//i.test(type);
        // A data file is only kept when it is not an HTML page (a captive portal's sign-in page answers 200 for any URL).
        const badData = /\/data\/[^?]*\.(json|geojson|bin)$/i.test(requestUrl.pathname) && /^text\/html/i.test(type);
        const badFont = isAppFont(requestUrl) && /^text\/html/i.test(type);
        if (response.ok && !badIcon && !badData && !badFont && !signInPageForCode(requestUrl, response)) {
          const copy = response.clone();
          caches.open(cacheName).then((cache) => cache.put(event.request, copy)).finally(arrived);
        } else arrived();
        return response;
      }).catch((error) => { arrived(); return cachedPictureFallback(cache, requestUrl, error); });
    })
  );
});

// The 3D map's files on their way into the caches, by address, so that each is downloaded once: the page's request waits for
// a save (never for another request of its own), and a save waits for either. Gone with the worker, which costs only a
// second download.
const saves = new Map();
const pageRequests = new Map();
// What the data sync is downloading for the first time, by address: the response, once its headers are in.
const syncDownloads = new Map();
// How long a request of the page waits for a save: one that has stalled must not hold up the opening of the map.
const JOIN_MS = 2000;
// Returns what says that the file has come, or is not coming.
function onItsWay(map, url) {
  let arrived;
  const going = new Promise((resolve) => { arrived = resolve; });
  map.set(url, going);
  return () => { if (map.get(url) === going) map.delete(url); arrived(); };
}
// Returns what hands the response to any page waiting for it; called with nothing, it says that none is coming.
function shareDownload(url) {
  let hand;
  const coming = new Promise((resolve) => { hand = resolve; });
  syncDownloads.set(url, coming);
  return (response) => {
    if (syncDownloads.get(url) !== coming) return;
    const html = /^text\/html/i.test(response?.headers.get("content-type") || "");
    // Its own copy, taken before the sync reads the body; the body is passed on as it arrives.
    hand(response?.ok && !html ? response.clone() : undefined);
    if (!response) syncDownloads.delete(url);
  };
}
// The page's own copy of what the sync is downloading, or nothing: then it asks the network itself.
async function fromSync(url) {
  return (await syncDownloads.get(url))?.clone();
}
// The copy that a save on its way has left, or nothing: then the page's request goes to the network as usual.
async function fromItsWay(cache, request) {
  const going = saves.get(request.url);
  if (!going) return undefined;
  await Promise.race([going, new Promise((resolve) => setTimeout(resolve, JOIN_MS))]);
  return cache.match(request);
}

// What the page may ask to have kept: this release's own engine, and the kinds of file under /data/ that the 3D map and
// the way along the paths are made of. An older release's address is refused, as its page is not given the engine either.
function savable(url) {
  if (url.origin !== self.location.origin) return false;
  const engine = OPTIONAL_CODE.some((file) => url.pathname === new URL(file, self.location.href).pathname);
  if (engine) return url.search === "" || url.search === RELEASE_QUERY;
  return /^\/data\/[^?]*\.(webp|bin|json|geojson)$/.test(url.pathname) && url.search === "";
}

// Fetches one file with little urgency and puts it where the fetch handler looks for it. { ok } once it is there, and
// { full } where the phone has no room for it. The page says on `port` when it has given up, and the fetch stops.
async function saveFile(address, port, base) {
  const stop = new AbortController();
  if (port) port.onmessage = () => stop.abort();
  let arrived;
  try {
    const url = new URL(address, self.location.href);
    if (!savable(url)) return { ok: false };
    const code = isAppCodePath(url.pathname);
    const cache = await caches.open(code ? APP_CACHE_NAME : DATA_CACHE_NAME);
    // Given up while the cache was opening: that is not heard again.
    if (stop.signal.aborted) return { ok: false, full: false };
    // It may be on its way already.
    const going = saves.get(url.href) || pageRequests.get(url.href);
    if (going) await Promise.race([going, new Promise((resolve) => stop.signal.addEventListener("abort", resolve))]);
    else arrived = onItsWay(saves, url.href);
    let old = await cache.match(url.href);
    if (!going || !old || old.headers.has(PLACES_OLD)) {
      // A copy that an update could not ask about is asked about now, and stays if it is still right.
      old = old?.headers.has(PLACES_OLD) ? old : undefined;
      const response = await fetch(url.href, { priority: "low", cache: "no-cache", signal: stop.signal, headers: old ? conditionalHeaders(old) : {} });
      if (old && response.status === 304) await cache.put(url.href, unmarked(old, await old.arrayBuffer()));
      else {
        const picture = url.pathname.endsWith(".webp");
        if (!usablePlacesFile(response) || (picture && !/^image\//i.test(response.headers.get("content-type") || ""))) return { ok: false };
        await cache.put(url.href, response);
      }
    }
    // The mark is the full set's: the base set, which nobody asked for, carries nothing through an update while saving data.
    if (code && !base) await cache.put(SAVED_MARK, new Response("1"));
    return { ok: true };
  } catch (error) {
    return { ok: false, full: Boolean(error && error.name === "QuotaExceededError") };
  } finally {
    arrived?.();
  }
}

// With no saved copy the server gets 2 seconds. With one, and `wait`, the page waits no longer than that: the answer still
// comes in behind, and is kept for the next load. Without `wait` the server gets the 2 seconds either way.
const BUILDINGS_TIMEOUT_MS = 2000;
const BUILDINGS_WAIT_MS = 400;
async function freshBuildings(event, wait) {
  const { request } = event;
  const cache = await caches.open(DATA_CACHE_NAME);
  const kept = await cache.match(request.url);
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), kept && wait ? DATA_SYNC_RESPONSE_TIMEOUT_MS : BUILDINGS_TIMEOUT_MS);
  const asked = fetch(request.url, { cache: "no-cache", signal: stop.signal })
    .then(async (response) => {
      if (!usablePlacesFile(response)) return kept || response;
      const whole = await wholeResponse(response);
      await cache.put(request.url, whole.clone()).catch(() => {});
      return whole;
    })
    .catch((error) => { if (kept) return kept; throw error; })
    .finally(() => clearTimeout(late));
  if (!kept || !wait) return asked;
  event.waitUntil(asked);
  return Promise.race([asked, new Promise((resolve) => setTimeout(resolve, wait, kept))]);
}

// A newer release's page asks for its own ?v= URLs while this older worker still controls it: that release's saved
// shell holds exactly those files, so no signal is needed. The URL names its release, so releases are never mixed.
async function otherReleaseMatch(request, url) {
  if (!url.searchParams.has("v")) return undefined;
  for (const name of await caches.keys()) {
    if (name === APP_CACHE_NAME || !/^forest-finds-app-/.test(name)) continue;
    const hit = await (await caches.open(name)).match(request);
    if (hit) return hit;
  }
  return undefined;
}

// Offline, a species picture or walk badge this device never saved is answered with the plain tree or walk picture
// rather than a blank. A walk badge's saved size, when there is one, comes first.
async function cachedPictureFallback(cache, requestUrl, error) {
  if (/\/data\/icons\/trees\/[^/]+\.png$/.test(requestUrl.pathname)) {
    const hit = await cache.match(`${requestUrl.origin}/data/icons/tree.png`);
    if (hit) return hit;
  }
  try {
    return await badgeSiblingFromCache(cache, requestUrl, error);
  } catch (failure) {
    const walkBadge = /\/data\/icons\/walk-badges\/[^/]+\.png$/.test(requestUrl.pathname);
    const hit = walkBadge && (await cache.match(`${requestUrl.origin}/data/icons/walks-walking.png`));
    if (hit) return hit;
    throw failure;
  }
}

// Offline, a badge size this device never saved (its screen density changed, or a size was only
// ever shown in a view it has not opened) is answered with the nearest size it did save, larger
// first, rather than a broken image. Anything else that fails stays a failure.
async function badgeSiblingFromCache(cache, requestUrl, error) {
  const match = /^(.*)-(\d+)\.png$/.exec(requestUrl.pathname);
  if (!match || !/\/data\/icons\//.test(match[1]) || !WALK_BADGE_SIZES.includes(Number(match[2]))) throw error;
  const wanted = Number(match[2]);
  const others = WALK_BADGE_SIZES.filter((size) => size !== wanted)
    .sort((a, b) => (a > wanted) === (b > wanted) ? Math.abs(a - wanted) - Math.abs(b - wanted) : (a > wanted ? -1 : 1));
  for (const size of others) {
    const hit = await cache.match(`${requestUrl.origin}${match[1]}-${size}.png`);
    if (hit) return hit;
  }
  throw error;
}
