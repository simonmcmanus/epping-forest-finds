// Public-realm and protected (TPO) trees for Chingford, Woodford, Wanstead, Leytonstone, Walthamstow and Leyton (beta). data/town-trees/ holds an
// index and one file per ~1 km cell; only the cells near what the reader is looking at are fetched, and the service worker keeps
// what was fetched for offline use. These trees are their own map type ("town-tree"), never part of state.trees, so nothing that
// pays coins, verifies or counts veteran trees can see them. See spec/spec-data-fetching.md "Town trees".

const TOWN_TREE_INDEX_URL = "data/town-trees/index.json";
const TOWN_TREE_DIR = "data/town-trees/";
const TOWN_TREE_SLUGS = ["chingford", "woodford", "wanstead", "leytonstone", "walthamstow", "leyton"];
// The box round those towns' borders (data/towns.json), [west, south, east, north]. A ring that does not reach it fetches
// nothing, so walking elsewhere in the Forest costs no request.
const TOWN_TREE_REGION = [-0.063, 51.549, 0.064, 51.647];
// A walking ring loads every cell touching it (plus this margin), nearest first: those towns' cells are the upper bound.
const TOWN_TREE_SCAN_MARGIN_METRES = 100;
// A town's own Trees list covers the whole town.
const TOWN_TREE_MAX_TOWN_CHUNKS = 60;
const TOWN_TREE_CONCURRENCY = 4;
const TOWN_TREE_TIMEOUT_MS = 20000;
// While cells are still arriving, their trees join state.townTrees at most this often: each change resorts and regroups.
const TOWN_TREE_PUBLISH_MS = 1000;

const TOWN_TREE_KIND_LABELS = { ordinary: "Public-realm tree", protected: "Protected tree (TPO)" };

// Species pictures for these trees only: the veteran register keeps its own shorter list (js/categories.js), so no
// veteran pin changes. Order matters: the more specific name first.
const TOWN_TREE_SPECIES_ICONS = [
  [/\bashleaf maple\b|acer negundo/, "tree-ashleaf-maple"],
  [/\browan\b|\bmountain ash\b|sorbus aucuparia/, "tree-rowan"],
  [/\bash\b|fraxinus/, "tree-ash"],
  [/\bitalian alder\b|alnus cordata/, "tree-italian-alder"],
  [/\balder\b|\balnus\b/, "tree-alder"],
  [/\bbeech\b|\bfagus\b/, "tree-common-beech"],
  [/\bbird cherry\b|prunus padus/, "tree-bird-cherry"],
  [/\bblackthorn\b|prunus spinosa/, "tree-blackthorn"],
  [/\bswedish whitebeam\b|sorbus intermedia/, "tree-swedish-whitebeam"],
  [/\bwhitebeam\b|sorbus aria/, "tree-common-whitebeam"],
  [/\bcrab apple\b|malus sylvestris/, "tree-crab-apple"],
  [/\bdowny birch\b|betula pubescens/, "tree-downy-birch"],
  [/\bhimalayan birch\b|betula utilis/, "tree-himalayan-birch"],
  [/\bpaper(bark)? birch\b|betula papyrifera/, "tree-paper-birch"],
  [/\bsilver birch\b|betula pendula/, "tree-silver-birch"],
  [/\bfalse acacia\b|robinia/, "tree-false-acacia"],
  [/\bfield maple\b|acer campestre/, "tree-field-maple"],
  [/\bnorway maple\b|acer platanoides/, "tree-norway-maple"],
  [/\bsilver maple\b|acer saccharinum/, "tree-silver-maple"],
  [/\bsugar maple\b|acer saccharum\b/, "tree-sugar-maple"],
  [/\bsycamore\b|acer pseudoplatanus/, "tree-sycamore"],
  [/\bhawthorn\b|crataegus/, "tree-hawthorn"],
  [/\bhoney locust\b|gleditsia/, "tree-honey-locust"],
  [/\bhorse chestnut\b|aesculus/, "tree-horse-chestnut"],
  [/\bhornbeam\b|carpinus/, "tree-hornbeam"],
  [/\bjuneberry\b|amelanchier/, "tree-juneberry"],
  [/\bsmall[- ]leaved lime\b|tilia cordata/, "tree-small-leaved-lime"],
  [/\blime\b|\btilia\b/, "tree-lime"],
  [/\blondon plane\b|platanus/, "tree-london-plane"],
  [/\boak\b|quercus/, "tree-english-oak"],
  [/\bholly\b|\bilex\b/, "tree-holly"], // after oak: Quercus ilex is the holm (holly) oak
  [/\bpear\b|pyrus/, "tree-pear"],
  [/\bpride of india\b|koelreuteria/, "tree-pride-of-india"],
  [/\bsweet ?gum\b|liquidambar/, "tree-sweet-gum"],
  [/\btree of heaven\b|ailanthus/, "tree-tree-of-heaven"],
  [/\bprivet\b|ligustrum/, "tree-tree-privet"],
  [/\bturkish hazel\b|corylus colurna/, "tree-turkish-hazel"],
  [/prunus avium.*plena|double gean/, "tree-wild-cherry-double-gean"],
  [/\bwild cherry\b|prunus avium/, "tree-wild-cherry"],
  [/\bwild service\b|sorbus torminalis/, "tree-wild-service"],
];

function townTreeIconSlug(commonName, latinName) {
  const text = `${commonName || ""} ${latinName || ""}`.toLowerCase();
  const match = TOWN_TREE_SPECIES_ICONS.find(([pattern]) => pattern.test(text));
  return match ? match[1] : "tree";
}

// --- Cells ---

// The key of the cell holding a point, the scheme the veteran chunks use.
function townTreeChunkKey(latitude, longitude) {
  return `lat${Math.floor(latitude * 100)}_lon${Math.floor(longitude * 100)}`;
}

function townTreeChunkBounds(key) {
  const match = /^lat(-?\d+)_lon(-?\d+)$/.exec(String(key));
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  return { south: lat / 100, west: lon / 100, north: (lat + 1) / 100, east: (lon + 1) / 100 };
}

// The index's cells within `metres` of a point, nearest first.
function townTreeChunksAround(index, latitude, longitude, metres) {
  if (![latitude, longitude, metres].every(Number.isFinite)) return [];
  const reach = metres + TOWN_TREE_SCAN_MARGIN_METRES;
  const lonScale = 111320 * Math.cos((latitude * Math.PI) / 180);
  const found = [];
  for (const chunk of (index && index.chunks) || []) {
    const box = townTreeChunkBounds(chunk.key);
    if (!box) continue;
    const away = Math.hypot(
      Math.max(box.south - latitude, 0, latitude - box.north) * 111320,
      Math.max(box.west - longitude, 0, longitude - box.east) * lonScale,
    );
    if (away > reach) continue;
    const centre = Math.hypot(((box.south + box.north) / 2 - latitude) * 111320, ((box.west + box.east) / 2 - longitude) * lonScale);
    found.push({ chunk, away, centre });
  }
  return found.sort((a, b) => a.away - b.away || a.centre - b.centre).map((entry) => entry.chunk);
}

// The index's cells that overlap a [west, south, east, north] box (a town's bounds).
function townTreeChunksInBounds(index, bounds, max = TOWN_TREE_MAX_TOWN_CHUNKS) {
  if (!Array.isArray(bounds) || bounds.length !== 4) return [];
  const [west, south, east, north] = bounds;
  return ((index && index.chunks) || []).filter((chunk) => {
    const box = townTreeChunkBounds(chunk.key);
    return box && box.west <= east && box.east >= west && box.south <= north && box.north >= south;
  }).slice(0, max);
}

function townTreeChunkUrl(chunk) {
  const file = String(chunk.file || `chunk-${chunk.key}.json`);
  return file.includes("/") ? file.replace(/^\.?\//, "") : `${TOWN_TREE_DIR}${file}`;
}

// --- One tree ---

// A record as the app holds it. `commonName` and `latinName` match the veteran records so name and species pictures work.
function townTreeItem(record, chunkKey, project) {
  if (!record || !record.id || (record.kind !== "ordinary" && record.kind !== "protected")) return null;
  const latitude = Number(record.lat);
  const longitude = Number(record.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return {
    townTree: true,
    id: String(record.id),
    chunkKey,
    kind: record.kind,
    latitude,
    longitude,
    point: project(longitude, latitude),
    commonName: (record.species && record.species.common) || "",
    latinName: (record.species && record.species.latin) || "",
    tpo: record.tpo || null,
    attributes: record.attributes || {},
    // A record from one source leaves the list out: it is its own id.
    sourceIds: Array.isArray(record.sourceIds) ? record.sourceIds : [String(record.id)],
  };
}

function townTreeName(tree) {
  return tree.commonName || tree.latinName || (tree.kind === "protected" ? "Protected tree" : "Tree");
}

function townTreeKindLabel(kind) {
  return TOWN_TREE_KIND_LABELS[kind] || "Tree";
}

// The shared kind mark (css/base.css .tree-kind-mark): a ring for public-realm trees, a diamond for protected ones.
function townTreeKindMarkHtml(kind) {
  return `<span class="tree-kind-mark tree-kind-mark--${kind === "protected" ? "protected" : "ordinary"}" aria-hidden="true"></span>`;
}

function townTreeHashKey(tree) {
  return tree ? `${tree.chunkKey}~${tree.id}` : "";
}

// The sources a record came from: a source id such as "waltham-forest-tpo" answers the "tpo:" ids.
function townTreeSources(tree, sources) {
  const prefixes = (tree.sourceIds || []).map((id) => String(id).split(":")[0]);
  const matched = (sources || []).filter((source) => prefixes.some((prefix) => String(source.id).split("-").includes(prefix)));
  return matched.length ? matched : (sources || []);
}

// --- Loading ---

const townTreeLoad = {
  index: null,
  indexState: "idle", // idle | loading | done | missing | error
  chunks: new Map(), // key -> { state: "loading" | "done" | "error", promise }
  ids: new Set(),
  waiting: new Map(), // "scan" | "town" -> the latest cell selection asked for before the index arrived
  wantedScan: [], // cell keys of the latest walking-ring request
  wantedTown: [], // cell keys of the latest town request
  indexPromise: null,
  active: 0,
  queue: [],
  pending: [], // trees of arrived cells not yet in state.townTrees
  publishedAt: -Infinity,
  publishTimer: 0,
};

// Forget everything fetched (the unit tests share one app, each starting from a fresh page).
function resetTownTreeLoad() {
  clearTimeout(townTreeLoad.publishTimer);
  Object.assign(townTreeLoad, { index: null, indexState: "idle", indexPromise: null, wantedScan: [], wantedTown: [], active: 0, queue: [], pending: [], publishedAt: -Infinity, publishTimer: 0 });
  townTreeLoad.waiting.clear();
  townTreeLoad.chunks.clear();
  townTreeLoad.ids.clear();
  state.townTrees = [];
}

function townTreesChanged() {
  if (typeof scheduleInteractiveDataChange === "function") scheduleInteractiveDataChange();
}

function publishTownTrees() {
  clearTimeout(townTreeLoad.publishTimer);
  townTreeLoad.publishTimer = 0;
  if (!townTreeLoad.pending.length) return false;
  // A new array, so the list and pin caches see the change.
  state.townTrees = state.townTrees.concat(townTreeLoad.pending);
  townTreeLoad.pending = [];
  townTreeLoad.publishedAt = Date.now();
  return true;
}

// Called as each cell settles: publish at once when nothing else is on the way, when it was the last cell a list was waiting
// on (the list stops saying "loading", so its trees must be in it), or when the last batch is old enough; otherwise later.
function publishTownTreesAfter(key) {
  const completes = [townTreeLoad.wantedScan, townTreeLoad.wantedTown]
    .some((keys) => keys.includes(key) && keys.every((wanted) => townTreeLoad.chunks.get(wanted)?.state !== "loading"));
  const wait = townTreeLoad.publishedAt + TOWN_TREE_PUBLISH_MS - Date.now();
  if (completes || wait <= 0 || (!townTreeLoad.active && !townTreeLoad.queue.length)) publishTownTrees();
  else if (!townTreeLoad.publishTimer) {
    townTreeLoad.publishTimer = setTimeout(() => { if (publishTownTrees()) townTreesChanged(); }, wait);
  }
}

function townTreeIndex() {
  return townTreeLoad.index;
}

// A failed fetch is kept: asking again on every redraw would loop (the failure itself redraws). Only Retry and the
// browser coming back online (retryTownTrees) forget it.
function ensureTownTreeIndex() {
  if (townTreeLoad.indexPromise) return townTreeLoad.indexPromise;
  townTreeLoad.indexState = "loading";
  townTreeLoad.indexPromise = Promise.resolve()
    .then(() => fetchMapData(TOWN_TREE_INDEX_URL, undefined, TOWN_TREE_TIMEOUT_MS))
    .then(async (response) => {
      // No index published: there are no town trees to show, which is not an error.
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Town tree index HTTP ${response.status}`);
      const index = await response.json();
      if (!index || !Array.isArray(index.chunks)) throw new Error("Town tree index invalid");
      return index;
    })
    .then((index) => {
      townTreeLoad.index = index;
      townTreeLoad.indexState = index ? "done" : "missing";
      const waiting = [...townTreeLoad.waiting.values()];
      townTreeLoad.waiting.clear();
      if (index) for (const select of waiting) select(index);
      townTreesChanged();
      return index;
    })
    .catch(() => {
      townTreeLoad.indexState = "error";
      townTreesChanged();
      return null;
    });
  return townTreeLoad.indexPromise;
}

function pumpTownTreeQueue() {
  while (townTreeLoad.active < TOWN_TREE_CONCURRENCY && townTreeLoad.queue.length) {
    townTreeLoad.active += 1;
    townTreeLoad.queue.shift()();
  }
}

function loadTownTreeChunk(chunk) {
  const known = townTreeLoad.chunks.get(chunk.key);
  if (known) return known.promise;
  const entry = { state: "loading", promise: null };
  townTreeLoad.chunks.set(chunk.key, entry);
  entry.promise = new Promise((resolve) => {
    townTreeLoad.queue.push(() => {
      Promise.resolve()
        .then(() => loadJsonWithin(townTreeChunkUrl(chunk), TOWN_TREE_TIMEOUT_MS))
        .then((data) => {
          if (!data || !Array.isArray(data.trees)) throw new Error("Town tree chunk invalid");
          const items = [];
          for (const record of data.trees) {
            const item = townTreeItem(record, chunk.key, projectLonLat);
            if (!item || townTreeLoad.ids.has(item.id)) continue;
            townTreeLoad.ids.add(item.id);
            items.push(item);
          }
          townTreeLoad.pending = townTreeLoad.pending.concat(items);
          entry.state = "done";
        })
        .catch(() => { entry.state = "error"; })
        .then(() => {
          townTreeLoad.active -= 1;
          pumpTownTreeQueue();
          publishTownTreesAfter(chunk.key);
          townTreesChanged();
          resolve();
        });
    });
    pumpTownTreeQueue();
  });
  return entry.promise;
}

function wantTownTreeChunks(purpose, select) {
  if (townTreeLoad.indexState === "missing") return;
  if (townTreeLoad.index) {
    select(townTreeLoad.index);
    return;
  }
  townTreeLoad.waiting.set(purpose, select);
  ensureTownTreeIndex();
}

function townTreeRingReachesRegion(latitude, longitude, metres) {
  const [west, south, east, north] = TOWN_TREE_REGION;
  const reach = metres + TOWN_TREE_SCAN_MARGIN_METRES;
  return Math.hypot(
    Math.max(south - latitude, 0, latitude - north) * 111320,
    Math.max(west - longitude, 0, longitude - east) * 111320 * Math.cos((latitude * Math.PI) / 180),
  ) <= reach;
}

// Fetch what a walking ring round a point needs. A ring with no size (a whole-forest survey) fetches nothing.
function requestTownTreesAround(latitude, longitude, metres) {
  if (!Number.isFinite(metres)) return;
  if (!townTreeRingReachesRegion(latitude, longitude, metres)) {
    townTreeLoad.wantedScan = [];
    townTreeLoad.waiting.delete("scan");
    return;
  }
  wantTownTreeChunks("scan", (index) => {
    const chunks = townTreeChunksAround(index, latitude, longitude, metres);
    townTreeLoad.wantedScan = chunks.map((chunk) => chunk.key);
    chunks.forEach(loadTownTreeChunk);
  });
}

function requestTownTreesForTown(town) {
  if (!town || !TOWN_TREE_SLUGS.includes(town.slug)) return;
  wantTownTreeChunks("town", (index) => {
    const chunks = townTreeChunksInBounds(index, town.bounds);
    townTreeLoad.wantedTown = chunks.map((chunk) => chunk.key);
    chunks.forEach(loadTownTreeChunk);
  });
}

// The town trees inside a ring, nearest first. `load` asks for any cell of it not yet held: only the walking ring does, so the
// cells fetched stay bounded by it however far the map is panned or zoomed out.
function townTreeEntriesWithin(latitude, longitude, maxMetres, { load = true } = {}) {
  if (load) requestTownTreesAround(latitude, longitude, maxMetres);
  return nearbyItemsByPointWithinDistance(state.townTrees, "tree", latitude, longitude, maxMetres)
    .map(({ tree, metres }) => ({ kind: "tree", type: "town-tree", item: tree, metres }));
}

// "loading", "error" or "" for the cells a list is waiting on: the ring's, or the town's on a town list.
function townTreesStatus({ town = null, latitude = null, longitude = null } = {}) {
  const wanted = town ? townTreeLoad.wantedTown : townTreeLoad.wantedScan;
  if (town && !TOWN_TREE_SLUGS.includes(town.slug)) return "";
  if (townTreeLoad.indexState === "loading" && townTreeLoad.waiting.has(town ? "town" : "scan")) return "loading";
  if (townTreeLoad.indexState === "error") {
    const inTown = town || (Number.isFinite(latitude) && typeof townForPoint === "function" && loadedTowns()
      && townForPoint(loadedTowns(), longitude, latitude));
    return inTown && TOWN_TREE_SLUGS.includes(inTown.slug) ? "error" : "";
  }
  const states = wanted.map((key) => townTreeLoad.chunks.get(key)?.state);
  if (states.includes("loading")) return "loading";
  return states.includes("error") ? "error" : "";
}

// "loading", "error" or "" for the #towntree= link in the address: whatever the filters or the reader's position, Nearby says
// the link is still on its way, or failed.
function townTreeLinkStatus() {
  if (typeof window === "undefined" || !window.location) return "";
  const key = new URLSearchParams(String(window.location.hash || "").replace(/^#/, "")).get("towntree");
  const { indexState, index, chunks } = townTreeLoad;
  if (!key || indexState === "missing") return "";
  if (indexState === "error") return "error";
  const chunkKey = key.split("~")[0];
  if (index && !index.chunks.some((chunk) => chunk.key === chunkKey)) return "";
  const cell = chunks.get(chunkKey)?.state;
  if (cell === "done") return "";
  return cell === "error" ? "error" : "loading";
}

// Whether a town's counts from the index are still on their way ("loading") or could not be fetched ("error").
function townTreeIndexStatus() {
  if (townTreeLoad.index || townTreeLoad.indexState === "missing") return "";
  return townTreeLoad.indexState === "error" ? "error" : "loading";
}

function retryTownTrees() {
  // Asked again, so a second failure is news and is said, however quickly it comes.
  for (const { error } of Object.values(TOWN_TREE_NOTES)) clearLoadingStatus(error);
  if (townTreeLoad.index) {
    for (const chunk of townTreeLoad.index.chunks) {
      if (townTreeLoad.chunks.get(chunk.key)?.state !== "error") continue;
      townTreeLoad.chunks.delete(chunk.key);
      loadTownTreeChunk(chunk);
    }
  } else if (townTreeLoad.indexState === "error") {
    townTreeLoad.indexPromise = null;
    ensureTownTreeIndex();
  }
  townTreesChanged();
}

function findTownTree(key) {
  const id = String(key).split("~")[1];
  if (!id) return null;
  const match = (tree) => tree.id === id;
  // A linked tree whose cell is in does not wait for the batch.
  if (townTreeLoad.pending.some(match)) publishTownTrees();
  return state.townTrees.find(match) || null;
}

// A shared #towntree= link names its cell, so it can be fetched before the link is applied.
function loadTownTreeForKey(key) {
  const chunkKey = String(key).split("~")[0];
  return ensureTownTreeIndex().then((index) => {
    const chunk = index && index.chunks.find((candidate) => candidate.key === chunkKey);
    return chunk ? loadTownTreeChunk(chunk) : null;
  });
}

// Whether a #towntree= link may still open: its index or cell is on the way or failed. False once the cell has loaded (the
// tree is then held, or the link is stale) or the index has no such cell. Starts the fetch if nothing has.
function townTreeLinkPending(key) {
  const { indexState, index, chunks } = townTreeLoad;
  if (indexState === "missing") return false;
  if (indexState === "error") return true;
  const chunkKey = String(key).split("~")[0];
  if (index && !index.chunks.some((chunk) => chunk.key === chunkKey)) return false;
  const state = chunks.get(chunkKey)?.state;
  if (!state) loadTownTreeForKey(key);
  return state !== "done";
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("online", () => { if (typeof state !== "undefined") retryTownTrees(); });
}

// After the app has loaded, the index and the cells of the beta town the reader stands in are fetched one at a time in the
// background, so they are on the device for offline use. They go through fetchMapData, which also stores them on a first
// visit that the service worker does not control yet; nothing is parsed into the map. Skipped on data saver and on slow
// connections, as the veteran register's loader does; iPhones report no connection type, so they fetch.
const TOWN_TREE_PREFETCH_DELAY_MS = 3000;
function townTreePrefetchAllowed() {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!connection) return true;
  return !connection.saveData && !/(^|-)2g$|3g/.test(connection.effectiveType || "");
}

// The beta town the user is standing in, or null. Only that town's cells are fetched in the background: a visitor anywhere
// else downloads none, and opening a town loads its cells on demand as it always did.
function townTreePrefetchTown() {
  const location = typeof state !== "undefined" ? state.userLocation : null;
  if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) return null;
  const towns = typeof loadedTowns === "function" ? loadedTowns() : null;
  if (!towns || typeof townForPoint !== "function") return null;
  const town = townForPoint(towns, location.longitude, location.latitude);
  return town && TOWN_TREE_SLUGS.includes(town.slug) ? town : null;
}

async function prefetchTownTreesInBackground(town) {
  const response = await fetchMapData(TOWN_TREE_INDEX_URL, undefined, TOWN_TREE_TIMEOUT_MS);
  if (!response.ok) return;
  const index = await response.json();
  for (const chunk of townTreeChunksInBounds(index, town.bounds, Infinity)) {
    if (!townTreePrefetchAllowed()) return;
    try {
      const cell = await fetchMapData(townTreeChunkUrl(chunk), undefined, TOWN_TREE_TIMEOUT_MS);
      if (cell.ok) await cell.arrayBuffer();
    } catch (error) {
      // A failed cell is simply fetched when a town asks for it.
    }
  }
}

// Runs the prefetch once, the first time (after the delay) the reader is known to stand in a beta town. Called again by each
// location fix (applyLocationFix); while the towns file is still on its way it looks again itself.
const townTreePrefetch = { due: false, started: false, timer: 0 };
function maybePrefetchTownTrees() {
  if (!townTreePrefetch.due || townTreePrefetch.started || !townTreePrefetchAllowed()) return;
  const town = townTreePrefetchTown();
  if (town) {
    townTreePrefetch.started = true;
    prefetchTownTreesInBackground(town).catch(() => {});
  } else if (state.userLocation && !(typeof loadedTowns === "function" && loadedTowns()) && !townTreePrefetch.timer) {
    townTreePrefetch.timer = setTimeout(() => { townTreePrefetch.timer = 0; maybePrefetchTownTrees(); }, TOWN_TREE_PREFETCH_DELAY_MS);
  }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const startTownTreePrefetch = () => setTimeout(() => { townTreePrefetch.due = true; maybePrefetchTownTrees(); }, TOWN_TREE_PREFETCH_DELAY_MS);
  if (document.readyState === "complete") startTownTreePrefetch();
  else window.addEventListener("load", startTownTreePrefetch, { once: true });
}

// --- Screens ---

// What is said while town trees are loading or have failed: for a list, for a #towntree= link, and for the About tab's counts.
const TOWN_TREE_NOTES = {
  list: { loading: "Loading public and protected trees…", error: "Some public and protected trees couldn't be loaded." },
  link: { loading: "Loading the tree from your link…", error: "Couldn't load the tree from your link." },
  counts: { loading: "Loading public and protected tree counts…", error: "Public and protected tree counts aren't available." },
};

// The note is rebuilt with the list, so it is no live region of its own: the words are said through the persistent status
// (announceLoadingStatusOnce), once, and cleared when the note goes so a later wait is said afresh.
function townTreesNoteHtml(status, kind = "list") {
  const text = status ? TOWN_TREE_NOTES[kind][status] : "";
  for (const texts of Object.values(TOWN_TREE_NOTES)) {
    for (const other of Object.values(texts)) if (other !== text) clearLoadingStatus(other);
  }
  if (!text) return "";
  const mark = `${kind}-${status}`;
  announceLoadingStatusOnce(text, `[data-town-trees-note="${mark}"]`);
  if (status === "loading") return `<p class="source-note town-trees-note" data-town-trees-note="${mark}">${text}</p>`;
  return `<div class="town-notice town-trees-note" data-town-trees-note="${mark}"><p>${text}</p><button class="button button-ghost button-small walks-retry" type="button" data-town-trees-retry>Retry</button></div>`;
}

// The Nearby heading's count when the list holds town trees: the one "notable trees" figure, as on a town's About tab
// (notableTrees, js/towns.js). Null when it holds none, so the veteran-only wording is unchanged. A town with no protected
// data says so rather than counting none.
function townTreeCountsText(entries, origin) {
  const count = (test) => entries.filter((entry) => !entry.outOfRadius && test(entry)).length;
  const ordinary = count((entry) => entry.type === "town-tree" && entry.item.kind === "ordinary");
  const protectedCount = count((entry) => entry.type === "town-tree" && entry.item.kind === "protected");
  if (!ordinary && !protectedCount) return null;
  const trees = notableTrees({ veteran: count((entry) => entry.type === "tree"), ordinary, protected: protectedCount });
  const towns = typeof loadedTowns === "function" && loadedTowns();
  const town = towns && townForPoint(towns, origin.longitude, origin.latitude);
  const counts = town && townTreeIndex() && townTreeIndex().towns && townTreeIndex().towns[town.slug];
  return { text: `${trees.count.toLocaleString("en-GB")} ${trees.label}`, note: !protectedCount && counts && !counts.protected ? NO_PROTECTED_TREE_DATA : "" };
}

// The source's borough names in full; any other maintainer is shown as recorded.
const TOWN_TREE_MAINTAINERS = { "LB Waltham Forest": "London Borough of Waltham Forest", "LB Redbridge": "London Borough of Redbridge", "LB Newham": "London Borough of Newham" };

function townTreeMaintainer(tree) {
  const recorded = tree.attributes && tree.attributes.maintainer;
  return recorded ? TOWN_TREE_MAINTAINERS[recorded] || recorded : null;
}

// The recorded trunk size is in centimetres. The source does not define it (docs/research/tree-data-2026-12-22/README.md); it is
// read as a diameter, so the girth worked out from it and the age that rests on the girth are estimates and labelled so.
function townTreeGirthMetres(tree) {
  const centimetres = parseFloat(tree.attributes && tree.attributes.trunkSize);
  return centimetres > 0 ? Math.round(centimetres * Math.PI) / 100 : null;
}

// The age and girth card, worked out as for a veteran tree. No age without a species: the growth rate rests on it.
function townTreeMeasurementStoryHtml(tree) {
  const girthMetres = townTreeGirthMetres(tree);
  if (girthMetres == null) return "";
  const age = tree.commonName || tree.latinName
    ? estimateTreeAgeFromGirth({ girthMetres, commonName: tree.commonName, latinName: tree.latinName })
    : null;
  return treeMeasurementStoryHtml([["Estimated age", age], ["Girth (estimate)", `${girthMetres}m`]]);
}

function townTreeRecordRows(tree, sources) {
  const orderStatus = !tree.tpo ? null
    : tree.tpo.orderStatus === "matched" ? "Order found in the council's order list"
      : "Order not found in the council's published list";
  const orderSource = tree.tpo && tree.tpo.orderStatus === "matched" && sources.find((source) => source.orderUrl);
  const attributes = tree.attributes || {};
  return [
    ["Maintained by", townTreeMaintainer(tree)],
    ["Trunk diameter (recorded)", attributes.trunkSize],
    ["Height", attributes.heightM],
    ["TPO reference", tree.tpo && tree.tpo.reference],
    ["TPO order", tree.tpo && tree.tpo.order],
    ["Order status", orderStatus],
    ["Council TPO page", orderSource ? orderSource.orderUrl : null],
  ];
}

// The setting is the source's description of where the tree is, not a statement about access. The source's oldest age band is
// worded "Veteran (over 150)"; only the age is kept, as these trees are not on the veteran register.
function townTreeTechnicalHtml(tree) {
  const attributes = tree.attributes || {};
  const rows = [
    ["Latin name", tree.latinName],
    ["Recorded setting", attributes.location],
    ["Recorded age band", attributes.ageCategory && attributes.ageCategory.replace(/^Veteran \((.*)\)$/i, (_, band) => band.charAt(0).toUpperCase() + band.slice(1))],
  ].filter(([, value]) => value);
  return rows.length ? `<details class="technical-details"><summary>Technical data</summary>${detailsHtml(rows)}</details>` : "";
}

// The Sources block at the foot of the page, with each source's credit and licence inside it.
function townTreeSourcesHtml(sources) {
  const credit = sources.map((source) => `<p class="source-note">${escapeHtml(source.attribution)} ${escapeHtml(source.licence)}.</p>`).join("");
  return sourcesSectionHtml(sources.map((source) => ({ url: source.url, title: source.name })))
    .replace("</ul></section>", () => `</ul>${credit}</section>`);
}

// The veteran tree page's layout (showTreeDetails), with what these records hold and none of its verification or coins.
function showTownTreeDetails(tree, distance) {
  const icon = appIconHtml(townTreeIconSlug(tree.commonName, tree.latinName), "app-icon title-icon");
  setInspectorSelectionChrome({ emoji: icon, showBack: true });
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = townTreeName(tree);
  els.inspectorType.innerHTML = `${townTreeKindMarkHtml(tree.kind)}${escapeHtml(townTreeKindLabel(tree.kind))}`;
  const distancePill = distance != null ? `<span data-live-field="distance">${walkInfoRouteHtml(distance)}</span>` : "";
  const mapsLink = openInMapsHtml(tree.latitude, tree.longitude, townTreeName(tree));
  const topRow = `<div class="detail-top-row">${distancePill}<span class="detail-top-actions">${mapsLink}${shareLocationHtml()}</span></div>`;
  const sources = townTreeSources(tree, townTreeIndex() && townTreeIndex().sources);
  const facts = `${topRow}${townTreeMeasurementStoryHtml(tree)}${treeRecordRowsHtml(townTreeRecordRows(tree, sources))}<p class="source-note">Beta record. Its position does not mean the tree is publicly accessible.</p>`;
  const guide = typeof treeGuideHtml === "function" ? treeGuideHtml(tree) : "";
  const nearby = nearbySectionsSoonHtml({ latitude: tree.latitude, longitude: tree.longitude, name: townTreeName(tree), subfilterKey: "trees" });
  const issue = reportIssueHtml({ type: townTreeKindLabel(tree.kind), name: townTreeName(tree), latitude: tree.latitude, longitude: tree.longitude });
  transitionInspectorBody(
    `<article class="tree-detail"><section class="tree-facts" aria-label="Tree facts">${facts}</section>${guide}<div data-live-nearby>${nearby}</div>${issue}${townTreeTechnicalHtml(tree)}${townTreeSourcesHtml(sources)}</article>`,
    routeScreenDirection(),
  );
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    townTreeChunkKey,
    townTreeChunkBounds,
    townTreeChunksAround,
    townTreeChunksInBounds,
    townTreeChunkUrl,
    townTreeIconSlug,
    townTreeItem,
    townTreeName,
    townTreeHashKey,
    townTreeRingReachesRegion,
    townTreeSources,
  };
}
