// The last status each load step reported, so Search can tell whether trees or places are still on
// their way (searchDataLoading, js/map-search.js).
const loadStepStatus = new Map();
function treesOrPlacesLoading() {
  return loadStepStatus.get("trees") === "loading" || loadStepStatus.get("places") === "loading";
}

// Only the trees step: the Nearby ring can look empty just because the nearest tree chunk is
// missing (js/nav.js walkingRadiusGrowBackMinutes). Places land much later and do not matter there.
function treesLoading() {
  return loadStepStatus.get("trees") === "loading";
}

// Search results are read from the loaded data, so they are re-run when that data lands while the
// Search screen is open. Only the screen's own results are redrawn: nothing else reads them.
// Set by loadMapData: the one redraw every data source that lands late goes through (search results, the open list, the map).
// Data that is not part of the map load (the walk checkpoints) calls it through refreshAfterLateData.
let interactiveDataChangeNotifier = null;
// Drops a Nearby refresh a dataset arrival has queued (set by the loader); the skeleton release has just drawn the list.
let cancelOverviewRefreshAfterData = () => {};
let overviewRefreshPending = () => false;
function refreshAfterLateData() {
  if (interactiveDataChangeNotifier) interactiveDataChangeNotifier();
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
  if (!state.userLocation || typeof ensureWalkingRadiusCoversNearest !== "function") return false;
  return ensureWalkingRadiusCoversNearest();
}

function setLoadStep(key, status, count) {
  loadStepStatus.set(key, status);
  // A finished or failed tree or place layer changes what Search can find (its loading note too).
  if ((key === "trees" || key === "places") && status !== "loading") refreshOpenSearchResults();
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

function shareWithDataCache(url, response) {
  if (!response.ok || !/^data\//.test(url)) return;
  if (typeof caches === "undefined" || typeof DATA_CACHE_VERSION === "undefined") return;
  if (!("serviceWorker" in navigator) || navigator.serviceWorker.controller) return;
  const copy = response.clone();
  const handOver = navigator.serviceWorker.getRegistration()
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
  await initialMapDownloads.catch(() => {});
  while (pendingDataHandOvers.size) await Promise.allSettled([...pendingDataHandOvers]);
}

// The town trees (data/town-trees/): every chunk is fetched in parallel and the results are joined, so the caller adds them
// to the map in one go. A chunk that fails to load loses only its own trees; a missing index gives none.
async function loadTownTreePlaces(indexUrl, fetchJson) {
  const index = await fetchJson(indexUrl, 20000);
  const chunks = Array.isArray(index && index.chunks) ? index.chunks : [];
  const loaded = await Promise.all(chunks.map((chunk) => Promise.resolve()
    .then(() => fetchJson(chunk.url, 30000))
    .then((data) => normalizeTownTrees(data || {}))
    .catch(() => [])));
  return loaded.flat();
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
// covers the body too: it stops once json() settles, so a place source that stalls resolves to its
// error path instead of holding the Places step open forever.
async function fetchMapData(url, options, timeoutMs = 60000) {
  const own = typeof AbortController !== "undefined" && !(options && options.signal) ? new AbortController() : null;
  const timeoutId = own ? setTimeout(() => own.abort(), timeoutMs) : null;
  let response;
  try {
    response = await fetch(url, own ? { ...options, signal: own.signal } : options);
  } catch (error) {
    if (timeoutId != null) clearTimeout(timeoutId);
    throw error;
  }
  if (timeoutId != null) {
    if (!response.ok || typeof response.json !== "function") clearTimeout(timeoutId);
    else {
      const readJson = response.json.bind(response);
      response.json = async () => {
        try { return await readJson(); } finally { clearTimeout(timeoutId); }
      };
    }
  }
  shareWithDataCache(url, response);
  return response;
}

async function loadMapData() {
  setLoadStep("trees", "loading");
  setLoadStep("places", "loading");
  setLoadStep("paths", "loading");
  setLoadStep("roads", "loading");
  setLoadStep("environment", "loading");
  setLoadStep("forest", "loading");

  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

    const results = new Array(chunks.length);
    const maxConcurrent = Math.min(6, chunks.length);
    let nextIndex = 0;
    let loadedCount = 0;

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
        const trees = await loadChunk(chunk).catch(() => delay(1000).then(() => loadChunk(chunk)));
        results[chunkIndex] = trees;
        loadedCount += trees.length;
        setLoadStep("trees", "loading", loadedCount);
        await delay(0);
      }
    };

    await Promise.all(Array.from({ length: maxConcurrent }, worker));

    return {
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
  const treeAttempts = [
    { load: () => loadTreeChunks(TREE_CHUNK_INDEX_URL), delayMs: 0 },
    ...fullFileAttempts.map((attempt) => ({
      delayMs: attempt.delayMs || 0,
      load: () => loadTreeDataset(attempt.url, attempt.timeoutMs),
    })),
  ];

  const treePromise = treeAttempts.reduce((promise, attempt) => {
    return promise.catch(() => delay(attempt.delayMs || 0).then(() => attempt.load()));
  }, Promise.reject())
    .then((data) => {
      setLoadStep("trees", "done", data.trees.length);
      return data;
    })
    .catch(() => {
      setLoadStep("trees", "error");
      return { trees: [], historicalNamedTreeEnrichment: null };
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
    if (doc && state.farTownPending && typeof openNearestTownWhenFar === "function") openNearestTownWhenFar();
    if (doc && typeof openTownsPageMap === "function") openTownsPageMap();
    if (typeof syncTownTabsStrip === "function") syncTownTabsStrip(); // a generated town page's strip, drawn without the beta's Walks tab
    notifyInteractiveDataChange();
    if (state.searchScreenOpen && typeof renderSearchResults === "function") renderSearchResults();
    if (arriving && state.townSlug && state.dataLoaded && typeof ensureOverviewTargetsVisible === "function") {
      ensureOverviewTargetsVisible({ animate: false });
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
    if (state.walksPage || state.townTab === "walks" || state.overviewFilters.includes(WALKS_FILTER_KEY) || launchRouteStillToApply() ||
      (typeof walkScreen === "function" && walkScreen())) notifyInteractiveDataChange();
    else { refreshOpenSearchResults(); requestDraw(); }
  };
  const applyWalks = (doc) => {
    setLoadedWalks(doc);
    notifyWalksChange();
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
      setLoadedWalks(null);
      walksStarted = false; // a later gate reopening tries again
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

  const treesAppliedPromise = Promise.all([treePromise, namedTreesPromise]).then(([treeData, namedTrees]) => {
    state.trees = treeData.trees
      .filter((tree) => tree.location && tree.location.wgs84)
      .map((tree) => ({
        ...tree,
        latitude: Number(tree.location.wgs84.latitude),
        longitude: Number(tree.location.wgs84.longitude),
        point: projectLonLat(Number(tree.location.wgs84.longitude), Number(tree.location.wgs84.latitude)),
      }))
      .filter((tree) => Number.isFinite(tree.latitude) && Number.isFinite(tree.longitude)
        && !(tree.latitude === 0 && tree.longitude === 0));
    pruneBeyondMapReach({ landmarks: false, cows: false });
    state.namedTreeStoriesByName = applyNamedTreeRegistry(
      state.trees,
      namedTrees,
      buildNamedTreeStoryIndex(treeData.historicalNamedTreeEnrichment),
    );
    // The "done" step above ran before these trees existed, so Search re-runs against them here.
    refreshOpenSearchResults();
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

    if (state.dataLoaded) {
      state.bounds = calculateBounds();
      refreshPanLimitAfterBoundsChange();
      // A /find/ landing's place is resolvable now that the data is in: select it rather than
      // replacing the server-rendered panel with the Nearby list.
      if (!state.selected && (!state.filterScreenOpen || mapSetupModalActive()) && !state.searchScreenOpen) {
        if (launchRouteStillToApply()) applySelectionFromHash(false);
        else selectOverview();
      } else {
        refreshSelectedDetailForNearbyData();
      }
      requestDraw();
      refitCategorySurveyAfterData();
    }
  });

  // Each dataset is useful on its own. The old loader joined every request here, which meant a
  // large environment file or a slow road request held back a shop-only view even though the
  // food landmarks were already available. Fetch every source in parallel and let each response
  // update the already-visible map independently.
  const notifyInteractiveDataChange = () => {
    refreshOpenSearchResults();
    if (!state.dataLoaded) return;
    state.bounds = calculateBounds();
    refreshPanLimitAfterBoundsChange();
    if (!state.selected && !state.clusterExpanded && (!state.filterScreenOpen || mapSetupModalActive()) && !state.searchScreenOpen) {
      if (launchRouteStillToApply()) applySelectionFromHash(false);
      else scheduleOverviewRefreshAfterData();
    }
    requestDraw();
    refitCategorySurveyAfterData();
  };
  // A burst of dataset arrivals rebuilds the Nearby list once, after the burst, not once per dataset: a trailing debounce
  // (each arrival re-arms it) with a maximum wait so a long burst still refreshes.
  const OVERVIEW_REFRESH_DEBOUNCE_MS = 150;
  const OVERVIEW_REFRESH_MAX_WAIT_MS = 400;
  let overviewRefreshTimer = null;
  let overviewRefreshFirstAt = 0;
  overviewRefreshPending = () => overviewRefreshTimer !== null;
  cancelOverviewRefreshAfterData = () => {
    clearTimeout(overviewRefreshTimer);
    overviewRefreshTimer = null;
  };
  const scheduleOverviewRefreshAfterData = () => {
    const now = Date.now();
    if (!overviewRefreshTimer) overviewRefreshFirstAt = now;
    clearTimeout(overviewRefreshTimer);
    const wait = Math.max(0, Math.min(OVERVIEW_REFRESH_DEBOUNCE_MS, overviewRefreshFirstAt + OVERVIEW_REFRESH_MAX_WAIT_MS - now));
    overviewRefreshTimer = setTimeout(() => {
      overviewRefreshTimer = null;
      // A group the reader expanded since the dataset arrived is theirs: a refresh would collapse it.
      if (state.selected || state.clusterExpanded || (state.filterScreenOpen && !mapSetupModalActive()) || state.searchScreenOpen) return;
      if (launchRouteStillToApply()) applySelectionFromHash(false);
      else selectOverview();
    }, wait);
  };
  interactiveDataChangeNotifier = notifyInteractiveDataChange;

  const businessById = new Map();
  // A business's page is /find/<slug>/ (findSlug); a plaque's is /plaques/<slug>/ (plaqueSlug) -- never both.
  const pageSlugFields = (business) => (business && business.plaque ? { plaqueSlug: business.slug } : { findSlug: (business && business.slug) || null });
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

  const fetchSlugIndex = (url) => fetchMapData(url)
    .then((r) => (r.ok ? r.json() : { entries: [] }))
    .catch(() => ({ entries: [] }));
  const businessSlugsPromise = Promise.all([fetchSlugIndex(BUSINESS_SLUGS_URL), fetchSlugIndex(PLAQUE_SLUGS_URL)])
    .then(([data, plaqueData]) => {
      // Every entry of the plaque index is a plaque: the file stays slim (slug, id, name), so the flag is added here.
      applyBusinessMetadata([...(data.entries || []), ...(plaqueData.entries || []).map((entry) => ({ ...entry, plaque: true }))]);
      return data;
    });

  const landmarkSources = [];
  const appendLandmarks = (places) => {
    if (!places.length) return;
    landmarkSources.push(...places);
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

  const normalizeOsmLandmarks = (data) => (data.features || [])
    .filter((feature) => feature.geometry && feature.geometry.type === "Point")
    .map((feature) => {
      const properties = feature.properties || {};
      const longitude = Number(feature.geometry.coordinates[0]);
      const latitude = Number(feature.geometry.coordinates[1]);
      const business = businessById.get(properties.id)
        || (properties.aliasIds || []).map((id) => businessById.get(id)).find(Boolean);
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

  const landmarkPromises = LANDMARK_URLS.map((url) => fetchMapData(url)
    .then((r) => {
      if (r.ok) return r.json();
      placeDataIncomplete = true;
      return { features: [] };
    })
    .catch(() => {
      placeDataIncomplete = true;
      return { features: [] };
    })
    .then((data) => {
      appendLandmarks(normalizeOsmLandmarks(data));
      return data;
    }));

  const folklorePromise = fetchMapData(FOLKLORE_URL)
    .then(async (r) => {
      if (!r.ok) throw new Error(`Folklore data HTTP ${r.status}`);
      return r.json();
    })
    .catch(() => {
      placeDataIncomplete = true;
      return { locations: [] };
    })
    .then((data) => {
      appendLandmarks(normalizeFolkloreLocations(data).map((place) => {
        const business = businessById.get(place.id)
        || (place.aliasIds || []).map((id) => businessById.get(id)).find(Boolean);
        return { ...place, ...pageSlugFields(business), verifiedAt: business?.verifiedAt || null, businessAddress: business?.address || null };
      }));
      return data;
    });

  const eventsPromise = fetchMapData(EVENTS_URL)
    .then(async (r) => {
      if (!r.ok) throw new Error(`Events data HTTP ${r.status}`);
      return r.json();
    })
    .catch(() => {
      placeDataIncomplete = true;
      return { events: [] };
    })
    .then((data) => {
      appendLandmarks(normalizeEventLocations(data));
      return data;
    });

  // Town trees (data/town-trees/) are an optional extra: loaded once the places and veteran trees are in flight,
  // never part of placesPromise, and a missing index means no town trees and a missing chunk loses only its own.
  const townTreesPromise = (async () => {
    appendLandmarks(await loadTownTreePlaces(TOWN_TREE_INDEX_URL, fetchJson));
  })().catch(() => {});

  const pathsPromise = fetchMapData(PATHS_URL)
    .then(async (r) => {
      if (!r.ok) throw new Error(`Paths data HTTP ${r.status}`);
      const data = await r.json();
      state.paths = clipLineItemsToMapReach((data.features || []).map(toPathFeature).filter(Boolean));
      setLoadStep("paths", "done", state.paths.length);
      notifyInteractiveDataChange();
      return data;
    })
    .catch(() => {
      setLoadStep("paths", "error");
      return { features: [] };
    });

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

  const roadsPromise = loadJson(ROADS_URL, 90000)
    .catch(() => delay(2000).then(() => loadJson(ROADS_URL, 120000)))
    .then(async (data) => {
      const roadFeatures = data.features || [];
      state.roads = [];
      const batchSize = 500;
      for (let i = 0; i < roadFeatures.length; i += batchSize) {
        const end = Math.min(i + batchSize, roadFeatures.length);
        for (let j = i; j < end; j++) {
          const road = toRoadFeature(roadFeatures[j]);
          if (road) state.roads.push(road);
        }
        if (i + batchSize < roadFeatures.length) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      // Cut at the reach in one pass (the outline is small and usually already in; if not, its arrival cuts them).
      state.roads = clipLineItemsToMapReach(state.roads);
      setLoadStep("roads", "done", state.roads.length);
      notifyInteractiveDataChange();
      return data;
    })
    .catch(() => {
      setLoadStep("roads", "error");
      return { features: [] };
    });

  const environmentPromise = fetchMapData(ENVIRONMENT_URL)
    .then(async (r) => {
      if (!r.ok) throw new Error(`Environment data HTTP ${r.status}`);
      const data = await r.json();
      state.environmentFeatures = clipFeaturesToMapReach((data.features || []).filter((feature) => feature && feature.geometry && feature.properties));
      state.waterFeatures = extractWaterFeatures(data.features || []).filter((water) => withinMapReach(water.point));
      setLoadStep("environment", "done", state.environmentFeatures.length);
      notifyInteractiveDataChange();
      // Buildings follow straight after the environment file rather than waiting for a draw.
      loadBuildingsIfNeeded();
      return data;
    })
    .catch(() => {
      setLoadStep("environment", "error");
      return { features: [] };
    });

  const layerPromises = FEATURE_LAYERS.map((layer) => fetchMapData(layer.url)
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

  const allLandmarkAndAuxiliaryPromises = [...landmarkPromises, folklorePromise, eventsPromise];
  const placesPromise = Promise.all([businessSlugsPromise, ...allLandmarkAndAuxiliaryPromises]);
  // The Places step finishes with the place sources alone, not with trees, paths or roads.
  placesPromise.then(() => {
    setLoadStep("places", "done", state.landmarks.length);
    notifyInteractiveDataChange();
  });
  const backgroundPromise = Promise.all([
    placesPromise,
    treesAppliedPromise,
    pathsPromise,
    roadsPromise,
    environmentPromise,
    ...layerPromises,
  ]).then(() => {
    const layerFeatureCount = state.layers.reduce((sum, layer) => sum + (layer.data.features || []).length, 0);
    setLoadStep("forest", "done", layerFeatureCount);
    notifyInteractiveDataChange();
    ensureRoutingGraphWhenIdle();
  });

  // Do not wait for any network response here. The canvas can render its fallback viewport
  // immediately, and every source above updates it as soon as it arrives. Waiting for even the
  // forest outline made a cold load look stuck behind the splash until a refresh populated the
  // service-worker cache; it also meant a filtered landing page could not show its own category
  // while unrelated layers were still downloading.
  state.bounds = calculateBounds();
  refreshPanLimitAfterBoundsChange();
  initialMapDownloads = backgroundPromise;
  return {
    treePromise: treesAppliedPromise,
    placesPromise,
    pathsPromise,
    roadsPromise,
    environmentPromise,
    backgroundPromise,
  };
}

const BUILDINGS_RETRY_FIRST_MS = 30000;
const BUILDINGS_RETRY_MAX_MS = 240000;

function loadBuildingsIfNeeded() {
  if (state.buildingsLoaded || state.buildingsLoading) return;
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
    })
    .catch(() => {
      state.buildingsLoading = false;
      state.buildingsFailures = (state.buildingsFailures || 0) + 1;
      const wait = Math.min(BUILDINGS_RETRY_FIRST_MS * 2 ** (state.buildingsFailures - 1), BUILDINGS_RETRY_MAX_MS);
      state.buildingsRetryAt = performance.now() + wait;
    });
}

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
  if (state.routingGraphReady || state.routingGraphBuilding) return;
  state.routingGraphBuilding = true;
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
    })
    .catch(() => {
      state.routingGraph = null;
      state.routingGraphReady = true; // don't retry on error -- fall back to the straight line for the rest of the session
      state.routingGraphBuilding = false;
    });
}
