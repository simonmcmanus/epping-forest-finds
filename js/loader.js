// The last status each load step reported, so Search can tell whether trees or places are still on
// their way (searchDataLoading, js/map-search.js).
const loadStepStatus = new Map();
function treesOrPlacesLoading() {
  return loadStepStatus.get("trees") === "loading" || loadStepStatus.get("places") === "loading";
}

// Only the trees: the Nearby ring can look empty just because the nearest tree chunk is missing
// (js/nav.js walkingRadiusGrowBackMinutes). The step reads "done" once the download ends, which is
// before the trees are in state.trees (they also wait for the named-tree stories), so both count as
// loading. Places land much later and do not matter there.
let treesAwaitingApply = false;
function treesLoading() {
  return treesAwaitingApply || loadStepStatus.get("trees") === "loading";
}

// Search results are read from the loaded data, so they are re-run when that data lands while the
// Search screen is open. Only the screen's own results are redrawn: nothing else reads them.
// Set by loadMapData: the one redraw every data source that lands late goes through (search results, the open list, the map).
// Data that is not part of the map load (the walk checkpoints) calls it through refreshAfterLateData.
let interactiveDataChangeNotifier = null;
// Drops a Nearby refresh a dataset arrival has queued; the skeleton release has just drawn the list.
// A burst of dataset arrivals rebuilds the Nearby list once, after the burst, not once per dataset: a trailing debounce
// (each arrival re-arms it) with a maximum wait so a long burst still refreshes.
const OVERVIEW_REFRESH_DEBOUNCE_MS = 150;
const OVERVIEW_REFRESH_MAX_WAIT_MS = 400;
// Places that arrive one after another over a slow network (landmarks, folklore, events) each used to rebuild the
// Nearby list on its own. Once the list is showing, a longer trailing wait lets a burst of arrivals share one rebuild.
const OVERVIEW_REFRESH_BATCH_DEBOUNCE_MS = 900;
const OVERVIEW_REFRESH_BATCH_MAX_WAIT_MS = 2000;
let overviewRefreshTimer = null;
let overviewRefreshFirstAt = 0;
function overviewRefreshPending() {
  return overviewRefreshTimer !== null || (dataChangePass !== null && dataChangePass.applies);
}
function cancelOverviewRefreshAfterData() {
  clearTimeout(overviewRefreshTimer);
  overviewRefreshTimer = null;
}
// True once the Nearby list is on screen: the late arrivals batch only then, so the first list still shows at once.
function overviewNearestListShowing() {
  return Boolean(document.querySelector("#inspectorBody .nearest-list.overview-list"));
}
function scheduleOverviewRefreshAfterData() {
  const now = Date.now();
  if (!overviewRefreshTimer) overviewRefreshFirstAt = now;
  clearTimeout(overviewRefreshTimer);
  const batching = typeof overviewNearestListShowing === "function" && overviewNearestListShowing();
  const debounce = batching ? OVERVIEW_REFRESH_BATCH_DEBOUNCE_MS : OVERVIEW_REFRESH_DEBOUNCE_MS;
  const maxWait = batching ? OVERVIEW_REFRESH_BATCH_MAX_WAIT_MS : OVERVIEW_REFRESH_MAX_WAIT_MS;
  const wait = Math.max(0, Math.min(debounce, overviewRefreshFirstAt + maxWait - now));
  overviewRefreshTimer = setTimeout(() => {
    overviewRefreshTimer = null;
    // A group the reader expanded since the dataset arrived is theirs: a refresh would collapse it.
    if (state.selected || state.clusterExpanded || (state.filterScreenOpen && !mapSetupModalActive()) || state.searchScreenOpen) return;
    // A /find/ landing's place is resolvable once the data is in: select it rather than replacing the
    // server-rendered panel with the Nearby list.
    // A browse point already on screen needs no re-applying: the address is the app's own rounded copy of it, and
    // applying that would nudge the anchor the reader tapped.
    const route = routeValueFromLocation();
    const anchorShown = new URLSearchParams(route).has(NEARBY_ANCHOR_PARAM) && urlMatchesCurrentScreen(route);
    if ((launchRouteStillToApply() || townTreeLinkHeld()) && !anchorShown) applySelectionFromHash(false);
    else selectOverview();
  }, wait);
}
function refreshAfterLateData() {
  if (interactiveDataChangeNotifier) interactiveDataChangeNotifier();
}

// Every dataset that lands asks for the same follow-up: the map's bounds, the overview or open detail, and a redraw.
// About eight datasets land within a few frames of each other on every boot (all of them from cache when offline), so
// doing that work per dataset repeated the most expensive steps (bounds over everything, the overview scan, a full map
// draw) many times over. Requests made in the same frame are served by one pass instead. A browser tab in the
// background does not run animation frames, so a short timer runs the pass there.
const DATA_CHANGE_FALLBACK_MS = 100;
let dataChangePass = null;
function scheduleInteractiveDataChange({ treesLanded = false } = {}) {
  if (!dataChangePass) {
    const pass = { applies: false, treesLanded: false, frame: 0, timer: 0 };
    const run = () => {
      if (dataChangePass !== pass) return;
      dataChangePass = null;
      if (pass.frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(pass.frame);
      clearTimeout(pass.timer);
      try { flushInteractiveDataChange(pass); } catch (error) { console.error(error); }
    };
    if (typeof requestAnimationFrame === "function") pass.frame = requestAnimationFrame(run);
    pass.timer = setTimeout(run, DATA_CHANGE_FALLBACK_MS);
    dataChangePass = pass;
  }
  // A dataset that lands before boot has revealed the map is picked up by boot's own first reveal, as it always was.
  if (state.dataLoaded) {
    dataChangePass.applies = true;
    if (treesLanded) dataChangePass.treesLanded = true;
  }
}

function flushInteractiveDataChange(pass) {
  refreshOpenSearchResults();
  if (!pass.applies || !state.dataLoaded) return;
  state.bounds = calculateBounds();
  refreshPanLimitAfterBoundsChange();
  if (!state.selected && !state.clusterExpanded && (!state.filterScreenOpen || mapSetupModalActive()) && !state.searchScreenOpen) {
    scheduleOverviewRefreshAfterData();
  } else if (pass.treesLanded) {
    refreshSelectedDetailForNearbyData();
  }
  requestDraw();
  refitCategorySurveyAfterData();
}

function refreshOpenSearchResults() {
  if (state.searchScreenOpen && typeof renderSearchResults === "function") renderSearchResults();
}

// Your Finds names each tree from the loaded tree data ("Tree #N" and the plain tree icon until then), so the
// open Community screen redraws its log when that data lands: the same redraw its outbox:change listener makes.
function refreshOpenCommunityLog() {
  if (document.getElementById("communityContributions") && typeof communityRenderContributions === "function") communityRenderContributions();
}

// A fix that arrived while trees loaded skipped the walking radius grow-back (js/nav.js). Re-run it
// once the trees are in state (not at the "done" step, which fires before they are: the ring would
// still read as empty). Only with a real fix, as before: without one nothing ever grew the ring.
function resumeWalkingRadiusGrowBackAfterTrees() {
  // The High Beach stand-in shown until the first fix is not a fix: growing the ring around it would leave the
  // reader's real position (which arrives a moment later) with a ring they never chose.
  if (typeof hasRealLocation !== "function" ? !state.userLocation : !hasRealLocation()) return false;
  if (typeof ensureWalkingRadiusCoversNearest !== "function") return false;
  return ensureWalkingRadiusCoversNearest();
}

// Search and routing read the paths and roads (a trail or road name, a walking route), which arrive after the places.
function pathsOrRoadsLoading() {
  return loadStepStatus.get("paths") === "loading" || loadStepStatus.get("roads") === "loading";
}

function setLoadStep(key, status, count) {
  loadStepStatus.set(key, status);
  // A finished or failed tree or place layer changes what Search can find (its loading note too).
  if ((key === "trees" || key === "places" || key === "paths" || key === "roads") && status !== "loading") refreshOpenSearchResults();
  // A town category page frames the places it lists, which are known only now: check the frame (js/app.js townFrameOffScreen).
  if (key === "places" && status === "done" && typeof townFrameScope === "function" && townFrameScope()) scheduleTownFrameCheck();
  const el = document.querySelector(`[data-load-step="${key}"]`);
  if (!el) return;
  el.classList.remove("pending", "loading", "done", "error");
  el.classList.add(status);

  // Done and failed are otherwise only drawn by CSS, so say them in text too.
  const statusEl = el.querySelector("[data-step-status]");
  if (statusEl) statusEl.textContent = status === "done" ? ", done" : status === "error" ? ", failed" : "";

  if (count != null) {
    const countEl = document.querySelector(`[data-step-count="${key}"]`);
    if (countEl) {
      countEl.textContent = count.toLocaleString();
    }
  }

  const steps = document.querySelectorAll("[data-load-step]");
  const complete = document.querySelectorAll("[data-load-step].done, [data-load-step].error").length;
  const bar = document.getElementById("loadingProgressBar");
  if (bar && steps.length > 0) {
    const percent = Math.round((complete / steps.length) * 100);
    bar.style.width = `${percent}%`;
    bar.parentElement?.setAttribute("aria-valuenow", String(percent));
  }
  // Every dataset has arrived (or failed): what the nav screens are built from will not change again at load.
  if (steps.length > 0 && complete === steps.length && typeof prepareNavScreensWhenIdle === "function") prepareNavScreensWhenIdle();
}

// A visitor's first visit: the service worker has just been registered but does not control this
// page yet, so the map files this page downloads would never reach its cache, and it used to
// download every one of them a second time (sw.js install now leaves a first install's data to the
// page). Hand each data file over as it arrives instead. Once a worker controls the page it caches
// what passes through it, so this does nothing then.
const pendingDataHandOvers = new Set();
let initialMapDownloads = Promise.resolve();
// Set once the walks fetch exists: the Walks list's Retry button calls it (js/app.js).
let retryWalksNow = null;
// Set once the walks loader exists: told when the walks beta turns on or off (applyFeatureGates, js/app.js).
let walksFeatureChanged = null;
// Likewise for the towns: the town notice's Retry (js/app.js).
let retryTownsNow = null;

// Set while the flat map's big files (paths, roads, water and nature, buildings) are held back, because the screen is the
// plain 3D forest of Places, which reads none of them (placesMapWantsLayers, js/places-map.js, releases them).
let releaseHeldLayers = null;
function flatLayersHeld() { return releaseHeldLayers !== null; }
function releaseFlatLayers() {
  const release = releaseHeldLayers;
  releaseHeldLayers = null;
  if (release) release();
}

// What failed to download, so Nearby says so (with Retry) instead of claiming there is nothing around.
// `trees` is "some" when tree chunks are missing and "all" when none arrived.
const mapDataMissing = { places: false, trees: "", retrying: false };
// Set once the map loader exists: the notice's Retry, and the browser coming back online.
let retryMapDataNow = null;

// The notice at the top of the Nearby list (placeDataNoteHtml, js/app.js). `keptPlace` is the remembered place that
// could not be reopened, which has its own sentence.
function mapDataNoticeHtml(keptPlace = false) {
  const { places, trees, retrying } = mapDataMissing;
  if (!places && !trees) return "";
  const what = [
    places ? (state.landmarks.length ? "some places" : "places") : "",
    trees ? (trees === "some" ? "some veteran trees" : "veteran trees") : "",
  ].filter(Boolean).join(" and ");
  const text = keptPlace && places ? "Couldn't load all place data. Showing Nearby." : `Couldn't load ${what}. Check your connection.`;
  return `<div class="town-notice" role="status"${keptPlace ? ' id="placeDataNote"' : ""}><p>${text}</p><button class="button button-ghost button-small walks-retry" type="button" data-map-data-retry${retrying ? " disabled" : ""}>${retrying ? "Retrying\u2026" : "Retry"}</button></div>`;
}

// True when an empty list for these filters may only be empty because of the failed download.
function mapDataMissingFor(filterKeys = []) {
  const all = !filterKeys.length;
  return Boolean((mapDataMissing.trees && (all || filterKeys.includes("trees")))
    || (mapDataMissing.places && (all || filterKeys.some((key) => key !== "trees" && key !== "cows"))));
}

if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("click", (event) => {
    const button = event.target && event.target.closest && event.target.closest("[data-map-data-retry]");
    if (button && retryMapDataNow) retryMapDataNow();
  });
}

// `wasControlled` is whether a worker controlled the page when the request went out. That is what decides whether the worker
// saw (and cached) the response: the worker can take control while the request is in flight, and a response that bypassed
// it still has to be handed over, or the worker's data sync downloads that file again.
function shareWithDataCache(url, response, wasControlled) {
  if (!response.ok || !/^data\//.test(url)) return;
  if (typeof caches === "undefined" || typeof DATA_CACHE_VERSION === "undefined") return;
  if (!("serviceWorker" in navigator) || wasControlled) return;
  const copy = response.clone();
  // A file can arrive before the browser has finished registering the worker (it answers "no registration" until then).
  const registering = typeof serviceWorkerRegistering !== "undefined" && serviceWorkerRegistering ? serviceWorkerRegistering.catch(() => null) : Promise.resolve();
  const handOver = registering
    .then(() => navigator.serviceWorker.getRegistration())
    .then(async (registration) => {
      if (!registration) return null;
      // The same name sw.js builds from the same marker (server.js flags both as local under the dev server).
      const cache = await caches.open(`forest-finds-data-${DATA_CACHE_VERSION}`);
      return cache.put(url, copy);
    })
    .catch(() => {});
  pendingDataHandOvers.add(handOver);
  handOver.finally(() => pendingDataHandOvers.delete(handOver));
}

// Resolves once this page's initial map downloads have finished and every one of them has reached
// the data cache. The worker takes control part-way through a first visit, and a background sync
// started then would find those files missing and download them all again
// (requestBackgroundDataSync in js/nav.js waits on this).
async function mapDataHandOverSettled() {
  // Held layers that are released meanwhile (releaseFlatLayers) are waited for too.
  for (let seen; seen !== initialMapDownloads;) {
    seen = initialMapDownloads;
    await seen.catch(() => {});
  }
  while (pendingDataHandOvers.size) await Promise.allSettled([...pendingDataHandOvers]);
}

// One JSON download, abandoned after timeoutMs. The timer runs until the body is read as well as the
// headers: a server that sends its headers and then stalls must not hang the loader.
async function loadJsonWithin(url, timeoutMs = 60000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchMapData(url, controller ? { signal: controller.signal } : undefined);
    if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
    return await response.json();
  } finally {
    if (timeoutId != null) clearTimeout(timeoutId);
  }
}

// Abandoned after timeoutMs unless the caller brings its own signal (loadJsonWithin does). The timer
// covers the body too: it stops once json() (or arrayBuffer() / text()) settles, so a place source that stalls resolves to its
// error path instead of holding the Places step open forever.
async function fetchMapData(url, options, timeoutMs = 60000) {
  const own = typeof AbortController !== "undefined" && !(options && options.signal) ? new AbortController() : null;
  const timeoutId = own ? setTimeout(() => own.abort(), timeoutMs) : null;
  let response;
  const wasControlled = typeof navigator !== "undefined" && "serviceWorker" in navigator && Boolean(navigator.serviceWorker.controller);
  try {
    response = await fetch(url, own ? { ...options, signal: own.signal } : options);
  } catch (error) {
    if (timeoutId != null) clearTimeout(timeoutId);
    throw error;
  }
  if (timeoutId != null) {
    if (!response.ok || typeof response.json !== "function") clearTimeout(timeoutId);
    else {
      // Whichever way the body is read (json, or arrayBuffer / text for the boot file's hash check), the timer stops with it.
      for (const reader of ["json", "arrayBuffer", "text"]) {
        if (typeof response[reader] !== "function") continue;
        const read = response[reader].bind(response);
        response[reader] = async () => {
          try { return await read(); } finally { clearTimeout(timeoutId); }
        };
      }
    }
  }
  shareWithDataCache(url, response, wasControlled);
  return response;
}

// The first-screen places file (scripts/generate-boot-places.js). `version` changes when the shape of a place record does,
// so a page and a file from different releases fall back to the source files instead of misreading each other.
const BOOT_PLACES_URL = "data/boot-places.json";
const BOOT_PLACES_VERSION = 1;
function isBootPlacesData(data) {
  return Boolean(data)
    && data.version === BOOT_PLACES_VERSION
    && Array.isArray(data.places)
    && data.places.length === data.count
    && data.places.length > 0
    && Boolean(data.sources) && typeof data.sources === "object";
}

// How a place's business metadata is looked up, shared by the source path here and by the generator's build of the boot file.
function businessForPlace(businessById, place) {
  return businessById.get(place.id) || (place.aliasIds || []).map((id) => businessById.get(id)).find(Boolean);
}

// A business's page is /find/<slug>/ (findSlug); a plaque's is /plaques/<slug>/ (plaqueSlug) -- never both.
function pageSlugFields(business) {
  return business && business.plaque ? { plaqueSlug: business.slug } : { findSlug: (business && business.slug) || null };
}

// The slug files as one list: business-slugs.json, then plaque-slugs.json whose entries are all plaques (the file stays slim,
// so the flag is added here). Shared by the source path and the generator of the boot file.
function businessIndexEntries(businessData, plaqueData) {
  return [...((businessData && businessData.entries) || []), ...(((plaqueData && plaqueData.entries) || []).map((entry) => ({ ...entry, plaque: true })))];
}

function normalizeOsmLandmarks(data, businessFor) {
  return (data.features || [])
    .filter((feature) => feature.geometry && feature.geometry.type === "Point")
    .map((feature) => {
      const properties = feature.properties || {};
      const longitude = Number(feature.geometry.coordinates[0]);
      const latitude = Number(feature.geometry.coordinates[1]);
      const business = businessFor(properties);
      return {
        ...properties,
        ...osmPlaqueProperties(properties),
        categoryTags: buildOsmCategoryTags(properties),
        latitude,
        longitude,
        point: projectLonLat(longitude, latitude),
        ...pageSlugFields(business),
        verifiedAt: business?.verifiedAt || null,
        businessAddress: business?.address || null,
        royal: business?.royal || properties.royal || null,
      };
    });
}

function normalizeFolklorePlaces(data, businessFor) {
  return normalizeFolkloreLocations(data).map((place) => {
    const business = businessFor(place);
    return { ...place, ...pageSlugFields(business), verifiedAt: business?.verifiedAt || null, businessAddress: business?.address || null };
  });
}

// --- Checking the boot file against the data files it was built from ---
// The generator records two SHA-256 per file: of its exact bytes (`sources`, the cheap check the website passes) and of its
// canonical text (`canonicalSources`). The native app bundles the same data re-serialised (native/scripts/sync-www.js strips
// whitespace and rounds coordinates), so its bytes never match but its canonical text does. Must stay identical to the
// canonicalDataText in scripts/generate-boot-places.js; test/boot-places.test.js holds the two together.
const BOOT_COORDINATE_DECIMALS = 6;
function roundBootCoordinates(value) {
  if (typeof value === "number") return Number(value.toFixed(BOOT_COORDINATE_DECIMALS));
  if (Array.isArray(value)) return value.map(roundBootCoordinates);
  return value;
}
function canonicalDataText(text) {
  return JSON.stringify(JSON.parse(text), (key, value) => (key === "coordinates" ? roundBootCoordinates(value) : value));
}

async function sha256Hex(bytes, subtle) {
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// True when every data file still is what the boot file was built from. A file that cannot be read, or a browser without
// crypto.subtle, counts as unchanged: the boot places stay as they are.
async function bootPlacesAreCurrent(boot, fetcher = fetchMapData) {
  const subtle = typeof crypto !== "undefined" && crypto.subtle;
  const canonical = boot.canonicalSources && typeof boot.canonicalSources === "object" ? boot.canonicalSources : {};
  const matches = await Promise.all(Object.entries(boot.sources).map(async ([url, expected]) => {
    try {
      const r = await fetcher(url);
      if (!r.ok) return true;
      const bytes = await r.arrayBuffer();
      if (!subtle) return true;
      if (await sha256Hex(bytes, subtle) === expected) return true;
      if (!canonical[url]) return false;
      let text;
      try { text = canonicalDataText(new TextDecoder().decode(bytes)); } catch { return false; }
      return await sha256Hex(new TextEncoder().encode(text), subtle) === canonical[url];
    } catch {
      return true;
    }
  }));
  return matches.every(Boolean);
}

async function loadMapData() {
  treesAwaitingApply = true;
  setLoadStep("trees", "loading");
  setLoadStep("places", "loading");
  setLoadStep("paths", "loading");
  setLoadStep("roads", "loading");
  setLoadStep("environment", "loading");
  setLoadStep("forest", "loading");

  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // On Places the 3D forest goes first (placesMapWoken, js/places-map.js; some seconds at most): the trees, paths and roads are
  // three times as large as all that it begins on, and nothing on that screen shows them. Anywhere else this waits for nothing.
  const forestFirst = () => (typeof placesMapWoken === "function" ? placesMapWoken() : null);

  const loadJson = loadJsonWithin;

  const loadTreeDataset = async (url, timeoutMs = 60000) => {
    const data = await loadJson(url, timeoutMs);
    if (!data || !Array.isArray(data.trees)) throw new Error("Tree data format invalid");
    return data;
  };

  const loadTreeChunks = async (indexUrl, timeoutMs = 20000) => {
    const index = await loadJson(indexUrl, timeoutMs);
    const chunks = Array.isArray(index && index.chunks) ? index.chunks : [];
    if (chunks.length === 0) throw new Error("Tree chunk index empty");
    await forestFirst();

    const results = new Array(chunks.length);
    const maxConcurrent = Math.min(6, chunks.length);
    let nextIndex = 0;
    let loadedCount = 0;
    let failedCount = 0;

    const loadChunk = async (chunk) => {
      const data = await loadJson(chunk.url, 30000);
      if (!data || !Array.isArray(data.trees)) throw new Error(`Tree chunk invalid: ${chunk.url}`);
      return data.trees;
    };

    const worker = async () => {
      while (nextIndex < chunks.length) {
        const chunkIndex = nextIndex;
        nextIndex += 1;
        const chunk = chunks[chunkIndex];
        const trees = await loadChunk(chunk).catch(() => delay(1000).then(() => loadChunk(chunk))).catch(() => null);
        if (!trees) { failedCount += 1; results[chunkIndex] = []; continue; }
        results[chunkIndex] = trees;
        loadedCount += trees.length;
        setLoadStep("trees", "loading", loadedCount);
        await delay(0);
      }
    };

    await Promise.all(Array.from({ length: maxConcurrent }, worker));
    if (failedCount === chunks.length) throw new Error("Every tree chunk failed");

    const loaded = {
      dataset: index.dataset,
      sourceFiles: index.sourceFiles,
      generatedAt: index.generatedAt,
      recordCount: index.recordCount,
      encoding: index.encoding,
      coordinateReferenceSystem: index.coordinateReferenceSystem,
      fields: index.fields,
      historicalNamedTreeEnrichment: index.historicalNamedTreeEnrichment || null,
      trees: results.flat(),
    };
    // The chunks that did arrive are carried on the error: the caller decides whether to use them.
    if (failedCount) throw Object.assign(new Error(`${failedCount} tree chunks failed`), { partial: loaded });
    return loaded;
  };

  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const mobileLike = navigator.maxTouchPoints > 0 && /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  const constrainedConnection = connection && (connection.saveData || /(^|-)2g$|3g/.test(connection.effectiveType || ""));
  const preferBaseTreeFile = mobileLike || constrainedConnection;
  const fullFileAttempts = preferBaseTreeFile
    ? [
        { url: TREE_URL, timeoutMs: 90000 },
        { url: TREE_URL, timeoutMs: 120000, delayMs: 2000 },
        { url: TREE_ENRICHED_URL, timeoutMs: 90000 },
      ]
    : [
        { url: TREE_ENRICHED_URL, timeoutMs: 60000 },
        { url: TREE_URL, timeoutMs: 90000 },
        { url: TREE_URL, timeoutMs: 120000, delayMs: 2000 },
      ];
  // The chunks first, then the full register. With some chunks missing, `partialAtOnce` shows the trees that arrived
  // straight away (offline, the full register is rarely cached); a Retry tries the full register before settling for them.
  const loadTrees = async ({ partialAtOnce }) => {
    let partial = null;
    try {
      return { data: await loadTreeChunks(TREE_CHUNK_INDEX_URL), missing: "" };
    } catch (error) {
      partial = (error && error.partial) || null;
    }
    if (!partial || !partialAtOnce) {
      for (const attempt of fullFileAttempts) {
        await delay(attempt.delayMs || 0);
        try { return { data: await loadTreeDataset(attempt.url, attempt.timeoutMs), missing: "" }; } catch {}
      }
    }
    if (partial) return { data: partial, missing: "some" };
    return { data: { trees: [], historicalNamedTreeEnrichment: null }, missing: "all" };
  };

  const treePromise = loadTrees({ partialAtOnce: true }).then(({ data, missing }) => {
    mapDataMissing.trees = missing;
    setLoadStep("trees", missing === "all" ? "error" : "done", missing === "all" ? undefined : data.trees.length);
    return data;
  });

  // Trees are the largest download by a wide margin. Keep that work in flight, but do not
  // make places (and their deep links) wait for every tree chunk to arrive. The map's other
  // layers below are sufficient to open and use a places-only view; when trees finish they
  // join the already interactive map without moving the user's camera.
  // Named-tree stories are a small optional extra: a failed or offline fetch resolves to no registry
  // and the trees load exactly as before.
  const namedTreesPromise = fetchMapData(NAMED_TREES_URL, undefined, 2500)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

  // The towns (data/towns.json) say which town a place is in, for a town category's list, and the next stage reads them
  // on every route, so every boot fetches them. A small optional extra, so it is NOT part of placesPromise: a stalled
  // file must not delay a /find/<slug>/ landing or a #place reveal. The first attempt is bounded (4 s); if it fails
  // or runs out, `failed` is set at once (a town path then shows its ordinary Nearby list) and one slower retry runs
  // in the background, and again when the browser comes back online. Whatever arrives late is applied the moment it
  // lands: setLoadedTowns clears `failed` and notifyInteractiveDataChange re-renders the town-scoped list.
  const fetchTowns = (timeoutMs) => fetchMapData(TOWNS_URL, undefined, timeoutMs)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  const applyTowns = (doc) => {
    setLoadedTowns(doc);
    // A ?town= arrival waiting for the towns takes its default view now (the Walks chip) and frames the town.
    const arriving = state.townArrivalPending && Boolean(doc);
    settleTownArrival();
    // A visitor inside a town is not far from the forest, however far its land is.
    if (typeof settleFarFromForestForTowns === "function") settleFarFromForestForTowns();
    if (doc && typeof openTownsPageMap === "function") openTownsPageMap();
    if (typeof syncTownTabsStrip === "function") syncTownTabsStrip(); // a generated town page's strip, drawn without the beta's Walks tab
    notifyInteractiveDataChange();
    if (state.searchScreenOpen && typeof renderSearchResults === "function") renderSearchResults();
    if (arriving && state.townSlug && state.dataLoaded && typeof ensureOverviewTargetsVisible === "function") {
      ensureOverviewTargetsVisible({ animate: !prefersReducedMotion() });
    }
    return doc;
  };
  let townsRetryPending = false;
  const retryTowns = (timeoutMs) => {
    if (loadedTowns() || townsRetryPending) return;
    townsRetryPending = true;
    fetchTowns(timeoutMs).then((doc) => {
      townsRetryPending = false;
      if (doc && !loadedTowns()) applyTowns(doc);
    });
  };
  retryTownsNow = () => {
    if (loadedTowns() || townsRetryPending) return;
    townsRegistry.failed = false;
    notifyInteractiveDataChange();
    townsRetryPending = true;
    fetchTowns(8000).then((doc) => {
      townsRetryPending = false;
      if (doc) applyTowns(doc);
      else { townsRegistry.failed = true; notifyInteractiveDataChange(); }
    });
  };
  fetchTowns(4000).then((doc) => {
    applyTowns(doc);
    if (typeof scheduleNativeIndex === "function") scheduleNativeIndex();
    if (!doc) {
      retryTowns(60000);
      window.addEventListener("online", () => retryTowns(60000));
    }
  });

  // The walks (data/walks.json) are an optional extra like the towns: one bounded attempt, never part of placesPromise, and
  // a later arrival (the browser coming back online) is applied the moment it lands. Without them the Walks chip lists nothing.
  // The walks are a beta feature (walksEnabled, js/walks.js): nothing is fetched for anyone without it. The quest walks and
  // the trail walks (official routes, start markers: data/walks-trails.json) are two files read as one list; the trails are
  // an extra, so their absence leaves the quest walks as they were.
  const fetchJson = (url, timeoutMs) => fetchMapData(url, undefined, timeoutMs)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  const fetchWalks = (timeoutMs) => Promise.all([fetchJson(WALKS_URL, timeoutMs), fetchJson(WALK_TRAILS_URL, timeoutMs)])
    .then(([main, trails]) => (main ? { ...main, walks: [...(main.walks || []), ...((trails && trails.walks) || [])] } : null));
  // Walks arriving (or the beta answer) change only walks surfaces: Nearby and its rows are patched in place, never rebuilt
  // (a rebuild flickers the row under a finger), unless a walks surface or a walk link is waiting on them.
  const notifyWalksChange = () => {
    // A check-in made on the Watch may be waiting for its walk.
    if (typeof applyWatchCheckIns === "function") applyWatchCheckIns();
    if (state.walksPage || state.townTab === "walks" || state.overviewFilters.includes(WALKS_FILTER_KEY) || launchRouteStillToApply() ||
      (typeof walkScreen === "function" && walkScreen())) notifyInteractiveDataChange();
    else { refreshOpenSearchResults(); requestDraw(); }
  };
  const walkLinkCanApply = () => state.dataLoaded && !state.selected && !state.searchScreenOpen && launchRouteStillToApply();
  const walkLinkWaiting = () => walkLinkPending() && walkLinkCanApply();
  // The walks gave up and the Walks page is standing in under /walks/<id>: settled, so not "pending", but the link still waits.
  const walkLinkStoodIn = () => Boolean(walkIdFromPath(window.location.pathname)) && !walkScreen() && walkLinkCanApply();
  const applyWalks = (doc) => {
    const linkWaiting = walkLinkWaiting() || walkLinkStoodIn();
    setLoadedWalks(doc);
    // A waiting /walks/<id> opens now, not on the batched refresh: once the walk is loaded nothing holds its address,
    // and a Nearby render in between (a location fix, the cattle) would write /nearby over it.
    if (linkWaiting) applySelectionFromHash(false);
    notifyWalksChange();
    if (typeof scheduleNativeIndex === "function") scheduleNativeIndex();
  };
  // Settled without the file: the Walks list says so rather than waiting for ever, and one slower retry runs in the
  // background (and again when the browser comes back online), applied the moment it lands, like the towns.
  let walksRetryPending = false;
  const retryWalks = (timeoutMs) => {
    if (!walksEnabled() || loadedWalks() || walksRetryPending) return;
    walksRetryPending = true;
    fetchWalks(timeoutMs).then((later) => {
      walksRetryPending = false;
      if (later && !loadedWalks()) applyWalks(later);
    });
  };
  // The unavailable message's Retry button: look again now, saying "Finding walks…" while it does.
  retryWalksNow = () => {
    if (loadedWalks() || walksRetryPending) return;
    walksRetryPending = true;
    walksRegistry.settled = false;
    notifyInteractiveDataChange();
    fetchWalks(8000).then((later) => {
      walksRetryPending = false;
      if (later) applyWalks(later);
      else { setLoadedWalks(null); notifyInteractiveDataChange(); }
    });
  };
  let walksStarted = false;
  let walksOnlineListening = false;
  const startWalks = () => {
    if (walksStarted || !walksEnabled()) return;
    walksStarted = true;
    fetchWalks(4000).then((doc) => {
      if (doc) {
        applyWalks(doc);
        return;
      }
      const linkWaiting = walkLinkWaiting();
      setLoadedWalks(null);
      walksStarted = false; // a later gate reopening tries again
      // As when the walks arrive: the waiting link takes its couldn't-load notice now, not on the batched refresh.
      if (linkWaiting) applySelectionFromHash(false);
      notifyInteractiveDataChange();
      retryWalks(60000);
      // Once, however many times the gate reopens and the first attempt fails again.
      if (!walksOnlineListening) {
        walksOnlineListening = true;
        window.addEventListener("online", () => retryWalks(60000));
      }
    });
  };
  // The feature answer (js/community.js) can arrive after boot: it starts the walks then, and a walks list already on screen is
  // redrawn when the gate closes or opens (applyFeatureGates, js/app.js).
  walksFeatureChanged = () => {
    startWalks();
    notifyWalksChange();
  };
  startWalks();

  const applyTrees = (treeData, namedTrees) => {
    // A tree already on the map keeps its object, so an open tree stays the one selected after a Retry.
    const onMap = new Map((state.trees || []).map((tree) => [tree.recordNumber ?? tree.id, tree]).filter(([id]) => id != null));
    state.trees = treeData.trees
      .filter((tree) => tree.location && tree.location.wgs84)
      .map((tree) => onMap.get(tree.recordNumber ?? tree.id) || ({
        ...tree,
        latitude: Number(tree.location.wgs84.latitude),
        longitude: Number(tree.location.wgs84.longitude),
        point: projectLonLat(Number(tree.location.wgs84.longitude), Number(tree.location.wgs84.latitude)),
      }))
      .filter((tree) => Number.isFinite(tree.latitude) && Number.isFinite(tree.longitude)
        && !(tree.latitude === 0 && tree.longitude === 0));
    treesAwaitingApply = false;
    pruneBeyondMapReach({ landmarks: false, cows: false });
    state.namedTreeStoriesByName = applyNamedTreeRegistry(
      state.trees,
      namedTrees,
      buildNamedTreeStoryIndex(treeData.historicalNamedTreeEnrichment),
    );
    // A tree people have confirmed as moved is drawn at its new position (js/community.js).
    if (typeof communitySyncMovedPositions === "function") communitySyncMovedPositions();
    // The "done" step above ran before these trees existed, so Search re-runs against them here.
    refreshOpenSearchResults();
    // A fix that arrived before the trees did (the phone is already at one) is checked against them now.
    if (typeof recordVisitsForFix === "function" && state.rawUserLocation) recordVisitsForFix(state.rawUserLocation);
    if (typeof treeAlertsTreesLoaded === "function") treeAlertsTreesLoaded();
    refreshOpenCommunityLog();
    // A checkpoint panel on screen shows its tree's facts from these trees, so it is redrawn now they are here.
    if (typeof walkScreen === "function" && walkScreen() && typeof renderWalkScreen === "function") renderWalkScreen({ inPlace: true });

    // A first GPS fix can arrive before the tree chunks. Re-derive the nearest tree once those
    // chunks land so location-triggered experiences, including the first-visit adventure, do not
    // miss their only opportunity to appear.
    if (state.userLocation && typeof refreshNearestTreeForNearbyOrigin === "function") {
      refreshNearestTreeForNearbyOrigin();
      if (typeof adventureMaybeShow === "function") window.setTimeout(adventureMaybeShow, 0);
    }

    // The overview refresh below redraws the ring and list at the grown radius.
    resumeWalkingRadiusGrowBackAfterTrees();

    // Bounds, the overview or open detail, and the redraw follow in the one pass every dataset that lands in this
    // frame shares (flushInteractiveDataChange).
    scheduleInteractiveDataChange({ treesLanded: true });
    if (typeof scheduleNativeIndex === "function") scheduleNativeIndex();
  };
  const treesAppliedPromise = Promise.all([treePromise, namedTreesPromise]).then(([treeData, namedTrees]) => applyTrees(treeData, namedTrees));

  // Each dataset is useful on its own. The old loader joined every request here, which meant a
  // large environment file or a slow road request held back a shop-only view even though the
  // food landmarks were already available. Fetch every source in parallel and let each response
  // update the already-visible map independently.
  const notifyInteractiveDataChange = () => scheduleInteractiveDataChange();
  interactiveDataChangeNotifier = notifyInteractiveDataChange;

  const businessById = new Map();
  const attachBusinessMetadata = () => {
    state.landmarks = state.landmarks.map((place) => {
      const business = businessById.get(place.id)
        || (place.aliasIds || []).map((id) => businessById.get(id)).find(Boolean);
      return business ? { ...place, ...pageSlugFields(business), verifiedAt: business.verifiedAt || null, businessAddress: business.address || null, royal: business.royal || place.royal || null } : place;
    });
    if (state.selected?.type === "landmark") {
      const updated = state.landmarks.find((place) => place.id === state.selected.item.id);
      if (updated) state.selected.item = updated;
    }
  };
  const applyBusinessMetadata = (entries) => {
    for (const entry of entries || []) businessById.set(entry.id, entry);
    attachBusinessMetadata();
    notifyInteractiveDataChange();
  };

  // Events are small and date-dependent, so they are never baked into the boot file: one request serves both paths.
  let eventsFailed = false;
  const fetchEvents = () => fetchMapData(EVENTS_URL)
    .then(async (r) => {
      if (!r.ok) throw new Error(`Events data HTTP ${r.status}`);
      const data = await r.json();
      eventsFailed = false;
      return data;
    })
    .catch(() => {
      eventsFailed = true;
      placeDataIncomplete = true;
      return { events: [] };
    });
  let eventsDataPromise = fetchEvents();

  // The source files path: every landmark file, business-slugs.json, folklore and events, each normalised and merged
  // as it lands. It is the path before the boot file existed, and the fallback when that file is missing, invalid or
  // stale.
  // `swapOnce` is the stale-boot-file rebuild: the places on screen stay until every source has landed, then the rebuilt
  // list replaces them in one step (a progressive rebuild would shrink the list to its first file and grow it back).
  // `retry` (the failed-download notice) swaps in a rebuild that is still partial when it holds more than is on screen.
  const loadPlacesFromSources = ({ swapOnce = false, retry = false } = {}) => {
    let downloadFailed = false;
    const businessFor = (place) => businessForPlace(businessById, place);
    const fetchSlugIndex = (url) => fetchMapData(url)
      .then((r) => (r.ok ? r.json() : { entries: [] }))
      .catch(() => ({ entries: [] }));
    const businessSlugsPromise = Promise.all([fetchSlugIndex(BUSINESS_SLUGS_URL), fetchSlugIndex(PLAQUE_SLUGS_URL)])
      .then(([data, plaqueData]) => {
        applyBusinessMetadata(businessIndexEntries(data, plaqueData));
        return data;
      });

    // Each file fills its own slot, and the list is always built in slot order (landmark files in LANDMARK_URLS order, then
    // folklore, then events), never in arrival order: the same id can sit in two files, and which one reconcile keeps (and
    // so which place is found, selected or linked) must not depend on which download finished first.
    const sourceSlots = [];
    let landmarkSources = [];
    const appendLandmarks = (places, slot) => {
      if (!places.length) return;
      sourceSlots[slot] = places;
      landmarkSources = sourceSlots.flat();
      if (swapOnce) return;
      state.landmarks = reconcileLinkedLandmarks(landmarkSources);
      pruneBeyondMapReach({ trees: false, cows: false });
      attachBusinessMetadata();
      const selected = state.selected;
      if (selected?.type === "landmark" && selected.item.linkedOsmId
        && places.some((place) => (place.linkedOsmId || place.id) === selected.item.id)) {
        showLandmarkDetails(selected.item, distanceFromUser(selected.item));
      }
      setLoadStep("places", "loading", state.landmarks.length);
      notifyInteractiveDataChange();
    };

    // A landmark file that failed or came back empty makes a rebuilt list partial: the swap then keeps the boot list.
    let landmarkFileMissing = false;
    const landmarkPromises = LANDMARK_URLS.map((url, index) => fetchMapData(url)
      .then((r) => {
        if (r.ok) return r.json();
        placeDataIncomplete = true;
        landmarkFileMissing = true;
        downloadFailed = true;
        return { features: [] };
      })
      .catch(() => {
        placeDataIncomplete = true;
        landmarkFileMissing = true;
        downloadFailed = true;
        return { features: [] };
      })
      .then((data) => {
        const places = normalizeOsmLandmarks(data, businessFor);
        if (!places.length) landmarkFileMissing = true;
        appendLandmarks(places, index);
        return data;
      }));

    const folklorePromise = fetchMapData(FOLKLORE_URL)
      .then(async (r) => {
        if (!r.ok) throw new Error(`Folklore data HTTP ${r.status}`);
        return r.json();
      })
      .catch(() => {
        placeDataIncomplete = true;
        landmarkFileMissing = true;
        downloadFailed = true;
        return { locations: [] };
      })
      .then((data) => {
        appendLandmarks(normalizeFolklorePlaces(data, businessFor), LANDMARK_URLS.length);
        return data;
      });

    const eventsPromise = eventsDataPromise.then((data) => {
      appendLandmarks(normalizeEventLocations(data), LANDMARK_URLS.length + 1);
      return data;
    });

    return Promise.all([businessSlugsPromise, ...landmarkPromises, folklorePromise, eventsPromise]).then((results) => {
      // A stale boot file whose rebuild failed keeps the boot places, which are complete: nothing to say then.
      if (!swapOnce || retry) mapDataMissing.places = downloadFailed;
      const rebuilt = swapOnce && landmarkSources.length && (!landmarkFileMissing
        || (retry && reconcileLinkedLandmarks(landmarkSources).length > state.landmarks.length));
      if (rebuilt) {
        // An open place still holds the pre-swap object until the swap re-points it below.
        const openBefore = state.selected?.type === "landmark" ? state.selected.item : null;
        state.landmarks = reconcileLinkedLandmarks(landmarkSources);
        pruneBeyondMapReach({ trees: false, cows: false });
        attachBusinessMetadata();
        if (openBefore?.id != null) {
          const swappedIn = state.landmarks.find((place) => place.id === openBefore.id);
          if (swappedIn) {
            state.selected = { ...state.selected, item: swappedIn };
            // Re-render only when the panel would read differently, so scroll and the walk chip are left alone.
            // Whole-object comparison; symbol-keyed caches are skipped by JSON, and the derived map point is ignored.
            const shown = (place) => JSON.stringify(place, (key, value) => (key === "point" ? undefined : value));
            if (shown(swappedIn) !== shown(openBefore)) showLandmarkDetails(swappedIn, distanceFromUser(swappedIn));
          }
        }
        setLoadStep("places", "loading", state.landmarks.length);
        notifyInteractiveDataChange();
      }
      if (typeof treeAlertsPlacesLoaded === "function") treeAlertsPlacesLoaded();
      return results;
    });
  };

  // The first-screen places file: every place already normalised, tagged and reconciled at build time
  // (scripts/generate-boot-places.js), so the places step is one fetch and one projection per place.
  const loadBootPlaces = () => fetchMapData(BOOT_PLACES_URL)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => (isBootPlacesData(data) ? data : null))
    .catch(() => null);

  const applyBootPlaces = (data) => {
    for (const place of data.places) place.point = projectLonLat(place.longitude, place.latitude);
    state.landmarks = data.places;
    pruneBeyondMapReach({ trees: false, cows: false });
    setLoadStep("places", "loading", state.landmarks.length);
    notifyInteractiveDataChange();
    if (typeof treeAlertsPlacesLoaded === "function") treeAlertsPlacesLoaded();
  };

  const applyEventLocations = (data) => {
    const events = normalizeEventLocations(data);
    if (!events.length) return;
    // The source path reconciles events with everything else. An event only changes that when a curated place links to its
    // id (never so far), so the boot path concatenates, and reconciles in full only in that case.
    const linkTargets = new Set(state.landmarks.filter((place) => place.linkedOsmId).map((place) => place.linkedOsmId));
    state.landmarks = events.some((event) => linkTargets.has(event.id))
      ? reconcileLinkedLandmarks(state.landmarks.concat(events))
      : state.landmarks.concat(events);
    pruneBeyondMapReach({ trees: false, cows: false });
    notifyInteractiveDataChange();
  };

  // Once the places are showing, the full source files are fetched in idle time. They are what the offline cache
  // holds and what the boot file was built from: a file that differs from the boot file's record of it (bytes, or the
  // canonical text a re-serialised native bundle shares) means the boot file is stale, and the places are rebuilt from
  // the sources (bootPlacesAreCurrent).
  let bootPlaces = null;
  const placesPromise = loadBootPlaces().then((boot) => {
    if (!boot) return loadPlacesFromSources();
    bootPlaces = boot;
    applyBootPlaces(boot);
    return eventsDataPromise.then(applyEventLocations);
  });
  // The Places step finishes with the place sources alone, not with trees, paths or roads.
  placesPromise.then(() => {
    if (typeof scheduleNativeIndex === "function") scheduleNativeIndex();
    setLoadStep("places", "done", state.landmarks.length);
    notifyInteractiveDataChange();
  });

  // Load order after the first paint. Places, the tree index and the tree chunks start straight away (the places files
  // and the tree index were already started by app.html's preloads); the Nearby list and the map's first useful
  // content come from them. Paths and roads follow once the places are in, and the heaviest detail (water and nature,
  // buildings, the forest land layers) waits for the browser to be idle after that, so it never competes with the
  // places for the connection or the main thread. Everything is still fetched on every visit, so all of it reaches the
  // offline cache. A launch URL that names one of these datasets, or a category landing (whose list may be built from
  // them), does not wait: its screen is the first thing the reader asked for.
  const launchHash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const launchNeeds = (...keys) => keys.some((key) => launchHash.has(key));
  const launchIsCategoryLanding = /^\/(nearby|places)\/[^/]/.test(window.location.pathname);
  // /places/ in 3D: the flat map's big files wait until something needs them. Not in the app, whose files are on the phone
  // and whose Siri and Spotlight index is made from them. An address with a hash may name something in one of them.
  const holdLayers = /^\/places\/?$/.test(window.location.pathname) && !window.location.hash && !Native.isNative
    && typeof placesMapShows === "function" && placesMapShows();
  const layersWanted = holdLayers ? new Promise((resolve) => { releaseHeldLayers = resolve; }) : Promise.resolve();
  const idleThen = (timeoutMs) => new Promise((resolve) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: timeoutMs });
    else setTimeout(resolve, Math.min(timeoutMs, 1000)); // Safari/iOS has no requestIdleCallback: keep the staggering
  });
  // A stalled places file must not hold paths and roads back for its whole 60 s bound.
  const placesSettledOrWaited = Promise.race([placesPromise.catch(() => null), delay(8000)]);
  const pathsAndRoadsTurn = holdLayers ? layersWanted : launchIsCategoryLanding || launchNeeds("path", "road")
    ? Promise.resolve()
    : placesSettledOrWaited.then(forestFirst).then(() => idleThen(500));

  // The full place sources are fetched (for the offline cache) and checked against the boot file once the browser is
  // idle after the places are in. A mismatch rebuilds the places from the sources, as before the boot file existed.
  // Part of initialMapDownloads (below): SYNC_DATA must not start before this page has fetched and handed over the landmark files.
  const bootVerifiedPromise = placesPromise
    .then(forestFirst)
    .then(() => (bootPlaces ? idleThen(1000).then(() => bootPlacesAreCurrent(bootPlaces)) : true))
    .then((current) => {
      if (current) return null;
      return loadPlacesFromSources({ swapOnce: true }).then(() => {
        setLoadStep("places", "done", state.landmarks.length);
        notifyInteractiveDataChange();
      });
    })
    .catch(() => {});

  retryMapDataNow = () => {
    if (mapDataMissing.retrying || (!mapDataMissing.places && !mapDataMissing.trees)) return;
    mapDataMissing.retrying = true;
    notifyInteractiveDataChange();
    const retries = [];
    if (mapDataMissing.trees) {
      retries.push(Promise.all([loadTrees({ partialAtOnce: false }), namedTreesPromise]).then(([{ data, missing }, namedTrees]) => {
        if (data.trees.length < state.trees.length) return; // never trade trees already on the map for fewer
        mapDataMissing.trees = missing;
        if (missing === "all") return;
        applyTrees(data, namedTrees);
        setLoadStep("trees", "done", state.trees.length);
      }));
    }
    const retryingPlaces = mapDataMissing.places;
    if (retryingPlaces) {
      placeDataIncomplete = false; // set again by any file that fails this time
      if (eventsFailed) eventsDataPromise = fetchEvents();
      retries.push(loadPlacesFromSources({ swapOnce: true, retry: true }));
    }
    Promise.all(retries).catch((error) => console.error(error)).then(() => {
      mapDataMissing.retrying = false;
      setLoadStep("places", "done", state.landmarks.length);
      if (retryingPlaces && !mapDataMissing.places) reopenKeptPlace();
      notifyInteractiveDataChange();
    });
  };

  const pathsPromise = pathsAndRoadsTurn.then(() => loadWalkLayer("paths")).then(retryWalkLayersIfMissing);

  // The tiny forest silhouette the places overview fills in place of the detailed layers (scripts/generate-forest-outline.js).
  fetchMapData(FOREST_OUTLINE_URL)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data || !Array.isArray(data.polygons)) return;
      state.forestOutline = data.polygons.map((flatLonLat) => {
        const count = flatLonLat.length / 2;
        const flat = new Float64Array(count * 2);
        for (let i = 0; i < count; i += 1) {
          const point = projectLonLat(flatLonLat[i * 2], flatLonLat[i * 2 + 1]);
          flat[i * 2] = point.x;
          flat[i * 2 + 1] = point.y;
        }
        return { flat, count };
      });
      requestDraw();
    })
    .catch(() => {});

  const roadsPromise = pathsAndRoadsTurn.then(() => loadWalkLayer("roads")).then(retryWalkLayersIfMissing);

  // The heavy detail layers go once paths and roads are in (or have waited long enough), when the browser is idle.
  const detailTurn = launchIsCategoryLanding || launchNeeds("water", "area", "railway")
    ? Promise.resolve()
    : layersWanted.then(() => Promise.race([Promise.all([pathsPromise, roadsPromise]), delay(20000)])).then(() => idleThen(1500));
  // The forest land layers are not held: the far-from-the-forest check and the map's reach are measured from them.
  const forestLayersTurn = holdLayers ? placesSettledOrWaited.then(forestFirst).then(() => idleThen(1500)) : detailTurn;

  environmentArrived = notifyInteractiveDataChange;
  const environmentPromise = detailTurn.then(loadEnvironment);

  const layerPromises = FEATURE_LAYERS.map((layer) => forestLayersTurn.then(() => fetchMapData(layer.url))
    .then(async (r) => {
      if (!r.ok) throw new Error(`${layer.label} HTTP ${r.status}`);
      return { ...layer, data: await r.json() };
    })
    .catch(() => ({ ...layer, data: { type: "FeatureCollection", features: [] } }))
    .then((resolved) => {
      state.layers = [...state.layers.filter((existing) => existing.key !== resolved.key), resolved]
        .sort((a, b) => FEATURE_LAYERS.findIndex((layer) => layer.key === a.key) - FEATURE_LAYERS.findIndex((layer) => layer.key === b.key));
      // A cold load's GPS fix usually lands before the boundary does, and the far-from-the-forest
      // check needs the boundary, so run it again now for a fix that is already in.
      if (resolved.key === "forest" && pruneBeyondMapReach({ lines: true })) refitCategorySurveyAfterData();
      if (resolved.key === "forest" && hasRealLocation()) {
        updateFarFromForest(state.userLocation.latitude, state.userLocation.longitude);
      }
      notifyInteractiveDataChange();
      return resolved;
    }));

  // What the loading strip and the background data sync wait for: not what is held back.
  const flatLayerPromises = [pathsPromise, roadsPromise, environmentPromise];
  const backgroundPromise = Promise.all([
    placesPromise,
    treesAppliedPromise,
    ...(holdLayers ? [] : flatLayerPromises),
    ...layerPromises,
  ]).then(() => {
    const layerFeatureCount = state.layers.reduce((sum, layer) => sum + (layer.data.features || []).length, 0);
    setLoadStep("forest", "done", layerFeatureCount);
    notifyInteractiveDataChange();
    ensureRoutingGraphWhenIdle();
    // The held steps do not finish, so the strip's last step never asks for this.
    if (holdLayers && typeof prepareNavScreensWhenIdle === "function") prepareNavScreensWhenIdle();
  });
  if (holdLayers) {
    layersWanted.then(() => {
      initialMapDownloads = Promise.all([initialMapDownloads, ...flatLayerPromises]);
      return Promise.all(flatLayerPromises).then(ensureRoutingGraphWhenIdle);
    }).catch(() => {});
  }

  // Do not wait for any network response here. The canvas can render its fallback viewport
  // immediately, and every source above updates it as soon as it arrives. Waiting for even the
  // forest outline made a cold load look stuck behind the splash until a refresh populated the
  // service-worker cache; it also meant a filtered landing page could not show its own category
  // while unrelated layers were still downloading.
  state.bounds = calculateBounds();
  refreshPanLimitAfterBoundsChange();
  initialMapDownloads = Promise.all([backgroundPromise, bootVerifiedPromise]);
  return {
    treePromise: treesAppliedPromise,
    placesPromise,
    pathsPromise,
    roadsPromise,
    environmentPromise,
    backgroundPromise,
  };
}

// Paths and roads, the two layers a walking route is found on. A failed download is tried once more at once, then asked for
// again later, waiting as long as the buildings do (below).
const missingWalkLayers = new Set();
let walkLayersRetrying = false;
let walkLayersFailures = 0;
let walkLayersRetryTimer = null;

async function loadWalkLayer(key) {
  const [url, toFeature] = key === "paths" ? [PATHS_URL, toPathFeature] : [ROADS_URL, toRoadFeature];
  try {
    const data = await loadJsonWithin(url, 90000)
      .catch(() => new Promise((resolve) => setTimeout(resolve, 2000)).then(() => loadJsonWithin(url, 120000)));
    const features = data.features || [];
    const items = [];
    const batchSize = 500;
    for (let i = 0; i < features.length; i += batchSize) {
      const end = Math.min(i + batchSize, features.length);
      for (let j = i; j < end; j++) {
        const item = toFeature(features[j]);
        if (item) items.push(item);
      }
      if (end < features.length) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    // Cut at the reach in one pass (the outline is small and usually already in; if not, its arrival cuts them).
    state[key] = clipLineItemsToMapReach(items);
    if (missingWalkLayers.delete(key)) state.routingGraphStale = true; // the graph in use was built without it
    setLoadStep(key, "done", state[key].length);
    scheduleInteractiveDataChange();
    return data;
  } catch (error) {
    missingWalkLayers.add(key);
    setLoadStep(key, "error");
    // Search's "Still loading paths and roads" note and a walking route "being worked out" read this step: redraw them.
    scheduleInteractiveDataChange();
    return { features: [] };
  }
}

function retryWalkLayersIfMissing(data) {
  if (!missingWalkLayers.size || walkLayersRetrying || walkLayersRetryTimer != null) return data;
  const wait = Math.min(BUILDINGS_RETRY_FIRST_MS * 2 ** walkLayersFailures, BUILDINGS_RETRY_MAX_MS);
  walkLayersRetryTimer = setTimeout(retryWalkLayers, wait);
  return data;
}

function retryWalkLayers() {
  if (walkLayersRetrying || !missingWalkLayers.size) return;
  clearTimeout(walkLayersRetryTimer);
  walkLayersRetryTimer = null;
  walkLayersRetrying = true;
  Promise.all([...missingWalkLayers].map(loadWalkLayer)).then(() => {
    walkLayersRetrying = false;
    walkLayersFailures = missingWalkLayers.size ? walkLayersFailures + 1 : 0;
    retryWalkLayersIfMissing();
    if (state.routingGraphStale) ensureRoutingGraph();
  });
}

// Water and areas. Retried as paths and roads are: after a failure with a growing wait, and as soon as the phone is back
// online. { features: [] } where it did not come.
let environmentFailures = 0;
let environmentRetryTimer = null;
let environmentLoading = false;
let environmentArrived = () => {}; // set by loadMapData, which redraws what reads it
function loadEnvironment() {
  clearTimeout(environmentRetryTimer);
  environmentLoading = true;
  return fetchMapData(ENVIRONMENT_URL)
    .then(async (r) => {
      if (!r.ok) throw new Error(`Environment data HTTP ${r.status}`);
      const data = await r.json();
      state.environmentFeatures = clipFeaturesToMapReach((data.features || []).filter((feature) => feature && feature.geometry && feature.properties));
      state.waterFeatures = extractWaterFeatures(data.features || []).filter((water) => withinMapReach(water.point));
      environmentFailures = 0;
      setLoadStep("environment", "done", state.environmentFeatures.length);
      environmentArrived();
      if (typeof scheduleNativeIndex === "function") scheduleNativeIndex();
      // Buildings follow the environment file rather than waiting for a draw, in idle time.
      if (typeof requestIdleCallback === "function") requestIdleCallback(() => loadBuildingsIfNeeded(), { timeout: 3000 });
      else setTimeout(loadBuildingsIfNeeded, 1000);
      return data;
    })
    .catch(() => {
      const wait = Math.min(BUILDINGS_RETRY_FIRST_MS * 2 ** environmentFailures, BUILDINGS_RETRY_MAX_MS);
      environmentFailures += 1;
      environmentRetryTimer = setTimeout(loadEnvironment, wait);
      setLoadStep("environment", "error");
      return { features: [] };
    })
    .finally(() => { environmentLoading = false; });
}
window.addEventListener("online", () => { if (environmentFailures && !environmentLoading) loadEnvironment(); });

// True while the graph in use lacks paths or roads: a route it does not find may still exist.
function routingGraphIncomplete() {
  return missingWalkLayers.size > 0 || Boolean(state.routingGraphStale) || Boolean(state.routingGraphReady && state.routingGraphBuilding);
}

const BUILDINGS_RETRY_FIRST_MS = 30000;
const BUILDINGS_RETRY_MAX_MS = 240000;

function loadBuildingsIfNeeded() {
  if (state.buildingsLoaded || state.buildingsLoading || flatLayersHeld()) return;
  // A failed fetch waits out a back-off (or the browser coming back online) so an offline
  // session does not refetch on every frame.
  if (performance.now() < (state.buildingsRetryAt || 0)) return;
  state.buildingsLoading = true;
  fetchMapData(BUILDINGS_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`Buildings data HTTP ${r.status}`);
      return r.json();
    })
    .then((data) => {
      state.buildingFeatures = clipFeaturesToMapReach((data.features || [])
        .filter((f) => f && f.geometry && f.properties));
      state.buildingsLoaded = true;
      state.buildingsLoading = false;
      state.buildingsRetryAt = 0;
      state.buildingsFailures = 0;
      state.buildingsRevealStartTime = performance.now();
      // A route that crossed a house now reads differently, so the walk chip is refreshed with the line.
      if (typeof updateSelectedDetailFields === "function") updateSelectedDetailFields();
      requestDraw();
      // Where each of them is, before the first route asks (js/renderer.js).
      const { buildingFeatures } = state;
      if (typeof requestIdleCallback === "function" && typeof buildingBoxes === "function") requestIdleCallback(() => buildingBoxes(buildingFeatures), { timeout: 5000 });
    })
    .catch(() => {
      state.buildingsLoading = false;
      state.buildingsFailures = (state.buildingsFailures || 0) + 1;
      const wait = Math.min(BUILDINGS_RETRY_FIRST_MS * 2 ** (state.buildingsFailures - 1), BUILDINGS_RETRY_MAX_MS);
      state.buildingsRetryAt = performance.now() + wait;
    });
}

// Back online after a failed tree or place download: try again straight away.
window.addEventListener("online", () => { if (retryMapDataNow) retryMapDataNow(); });

// Back online after a failed paths or roads download: try again straight away.
window.addEventListener("online", retryWalkLayers);

// Back online after a failed buildings fetch: try again straight away.
window.addEventListener("online", () => {
  if (!state.buildingsFailures) return;
  state.buildingsRetryAt = 0;
  loadBuildingsIfNeeded();
});

// Starts the routing graph build (ensureRoutingGraph below) once the map data is in and the browser is idle, so the graph is ready before a place is
// picked: on a tilted heading-up map every yield of the build waits behind a full 3D frame, and building only
// after a pick made the walking route arrive seconds late. requestIdleCallback keeps it out of boot and
// first-draw work; its timeout still starts it if a busy map never goes idle. The build itself stays chunked.
function ensureRoutingGraphWhenIdle() {
  const start = () => ensureRoutingGraph();
  if (typeof requestIdleCallback === "function") requestIdleCallback(start, { timeout: 3000 });
  else setTimeout(start, 1000);
}

// Builds the road/path routing graph used by the selected-route line (js/routing.js,
// selectedRoutePoints in js/renderer.js). Not a network fetch like loadBuildingsIfNeeded above --
// state.roads/state.paths are already in memory from loadMapData -- but kept here for the same
// reason: a derived piece of state that must never block the caller. It is started at idle
// once the map data has loaded (ensureRoutingGraphWhenIdle above) and is also safe to call on demand, so building it
// is handed off to buildRoutingGraphAsync (js/routing.js), which yields to the main thread
// between batches rather than doing the ~120k-node build in one blocking call. Guarded by
// state.routingGraphBuilding/state.routingGraphReady exactly like state.buildingsLoading/
// state.buildingsLoaded, so repeated calls (it's called on every drawSelectedRoute) are free
// once building has started.
function ensureRoutingGraph() {
  // Built once, and again when a layer that failed has arrived; the old graph serves meanwhile. A build that threw is not repeated.
  if (state.routingGraphBuilding || (state.routingGraphReady && !(state.routingGraphStale && state.routingGraph))) return;
  // It is built from whatever roads and paths are in state. Built before they have arrived it would
  // be empty for the rest of the session, so every route would stay a straight line. Until both are settled the
  // caller keeps drawing its straight-line fallback (the graph is not ready), and the draw their arrival asks
  // for calls this again.
  if (pathsOrRoadsLoading()) return;
  state.routingGraphBuilding = true;
  state.routingGraphStale = false;
  buildRoutingGraphAsync(state.roads, state.paths, unprojectPoint, distanceMetres)
    .then((graph) => {
      state.routingGraph = graph;
      state.routingGraphReady = true;
      state.routingGraphBuilding = false;
      // Correct the selected-target distance/walk-time chip the instant the graph becomes
      // ready, rather than waiting for the next GPS fix to happen to call updateSelectedDetailFields.
      updateSelectedDetailFields();
      // The same staleness applies to the viewport itself, not just the chip: the fit that ran
      // when the selection was made could only see the straight-line fallback, because this graph
      // was still building. Re-fit now that the real (often much longer, winding) route is known.
      // Non-forced and animation-aware -- see refitSelectionAfterRoutingGraphReady in index.html.
      if (typeof refitSelectionAfterRoutingGraphReady === "function") refitSelectionAfterRoutingGraphReady();
      requestDraw();
      // A layer arrived while this one was being built.
      if (state.routingGraphStale) ensureRoutingGraph();
    })
    .catch(() => {
      state.routingGraph = null;
      state.routingGraphReady = true; // don't retry on error -- fall back to the straight line for the rest of the session
      state.routingGraphBuilding = false;
    });
}
