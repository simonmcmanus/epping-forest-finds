// Epping Forest Finds — what the iPhone app hands to Siri, Shortcuts and Spotlight (spec/spec-native.md "Siri, Shortcuts and
// Spotlight"): the walks Siri can start, the categories and tree species Siri can show, the places and ponds Siri can head to, the
// walks, categories, species and named places Spotlight lists (with a "Nearest …" result for each category and species), and the tagged trees, which are sent apart because there are thousands of them.
//
// A classic script loaded before js/app.js (see app.html). Talks to the shell only through Native.siri, which is null
// everywhere but the iPhone app, so on the web nothing here does anything.

const NATIVE_INDEX_WALKS_KEY = "ff-native-walks-v1";
const NATIVE_INDEX_SPOTLIGHT_KEY = "ff-native-spotlight-v1";
const NATIVE_INDEX_CATEGORIES_KEY = "ff-native-categories-v1";
const NATIVE_INDEX_TREES_KEY = "ff-native-trees-v1";
const NATIVE_INDEX_PLACES_KEY = "ff-native-places-v1";
// The ids of the places last featured by nearness, for a launch with no location yet. Ids only, never the position.
const NATIVE_INDEX_FEATURED_KEY = "ff-native-featured-v1";
// The most places Siri hears in one breath ("Take me to <place>"): each is a phrase (ForestAppIntents.swift), and fewer
// are heard when the categories and walks leave less room (nativeFeaturedRoom).
const NATIVE_FEATURED_PLACES = 75;
// What the phrases add up to at most: Siri's 1000, less a margin.
const NATIVE_PHRASE_BUDGET = 980;
// The phrases in ForestAppIntents.swift: how many each category or species name and each walk name is said in, and how
// many name nothing.
const NATIVE_PHRASES_PER_CATEGORY_NAME = 8;
const NATIVE_PHRASES_PER_WALK_NAME = 2;
const NATIVE_PHRASES_WITHOUT_VALUE = 11;
// How far the reader goes from where the featured places were chosen before they are chosen again.
const NATIVE_FEATURED_MOVE_METRES = 1000;
// Set while the categories and Spotlight the shell holds may list walks.
const NATIVE_INDEX_WALKS_LISTED_KEY = "ff-native-walks-listed-v1";
const NATIVE_INDEX_DELAY_MS = 2000;
// Siri allows about 1000 phrases, one for each name of each entry in each phrase (ForestAppIntents.swift). There are many
// categories, so each gets one synonym, or two for an "&" title ("pub", "pubs" for "Pubs & bars"), which is awkward to say;
// the few tree species get two ("oak tree", "oak").

// The words someone might search for each category (and for any place listed under it), singular and plural.
const NATIVE_CATEGORY_WORDS = {
  nature: ["nature", "wildlife", "outdoors"],
  trees: ["tree", "trees", "veteran tree", "veteran trees", "woodland"],
  cows: ["cow", "cows", "cattle", "longhorn", "longhorns"],
  ponds_streams: ["pond", "ponds", "stream", "streams", "lake", "lakes", "water"],
  food: ["food", "eat", "drink", "places to eat"],
  pubs: ["pub", "pubs", "bar", "bars", "inn", "beer"],
  restaurants: ["restaurant", "restaurants", "lunch", "dinner"],
  cafes: ["cafe", "cafes", "café", "cafés", "coffee", "tea", "tea hut", "tea huts"],
  shops: ["shop", "shops", "store", "stores"],
  transport: ["transport", "travel"],
  bus: ["bus", "buses", "bus stop", "bus stops"],
  underground: ["tube station", "underground", "tube", "tube stations"],
  national_rail: ["train", "trains", "rail", "railway", "train station", "train stations", "overground"],
  parking: ["car park", "parking", "car parks"],
  history: ["history", "heritage"],
  historic: ["historic site", "historic", "historic sites", "heritage"],
  plaques: ["plaque", "plaques", "blue plaque", "blue plaques"],
  monuments: ["monument", "monuments", "memorial", "memorials", "war memorial"],
  ww2: ["ww2", "wwii", "world war two", "second world war"],
  locations: ["location", "locations", "places"],
  churches: ["church", "churches", "chapel", "chapels"],
  education: ["school", "schools", "college", "colleges", "education"],
  medicine: ["doctor", "doctors", "hospital", "hospitals", "pharmacy", "chemist", "medical"],
  campsites: ["campsite", "campsites", "camping"],
  courts: ["court", "courts"],
  gyms: ["gym", "gyms", "fitness"],
  leisure: ["leisure", "attraction", "attractions", "things to do"],
  stories: ["story", "stories"],
  legends: ["legend", "legends", "folklore", "myth", "myths", "ghost", "ghosts"],
  literature: ["literature", "book", "books", "author", "authors"],
  film_tv: ["film", "films", "movie", "movies", "tv", "television", "filming locations"],
  art: ["art", "artist", "artists", "gallery"],
  events: ["event", "events", "what's on"],
  walks: ["walk", "walks", "trail", "trails", "hike", "hikes"],
};

// Categories whose things are not places, and arrive on their own: they are in the app for everyone, so they are always listed.
const NATIVE_OWN_DATA_CATEGORIES = new Set(["trees", "cows", "ponds_streams"]);

// The words a category is searched by: the list above, its name and how one of it is called.
function nativeCategoryWords(key) {
  const meta = FILTER_GROUPS_BY_KEY.get(key) || FILTER_SUBFILTERS_BY_KEY.get(key);
  const words = [...(NATIVE_CATEGORY_WORDS[key] || []), ...(meta ? [meta.label, ...meta.nouns] : [])];
  return [...new Set(words.map((word) => word.toLowerCase()))];
}

// The words Siri also takes for an entry: the first few beside its title.
function nativeSpokenWords(title, words) {
  // An "&" title takes the first two words, which are its singular and plural.
  return words.filter((word) => word.toLowerCase() !== title.toLowerCase()).slice(0, title.includes("&") ? 2 : 1);
}

function nativeCategoryPath(key) {
  const group = FILTER_GROUPS_BY_KEY.get(key);
  return nearbyLandingPathForFilters(group ? group.subfilters.map((subfilter) => subfilter.key) : [key]);
}

function nativeSpeciesWords(guide) {
  const name = searchSpeciesName(guide);
  const one = name.toLowerCase();
  const many = /(ch|sh)$/.test(one) ? `${one}es` : /y$/.test(one) ? `${one.slice(0, -1)}ies` : `${one}s`;
  return [...new Set([one, many, `${one} tree`, `${one} trees`, guide.name, guide.latin])];
}

function nativeSpeciesPath(guide) {
  return `${ROUTE_PATHS[ROUTE_SEARCH]}?species=${encodeURIComponent(guide.key)}`;
}

// The link that goes to the nearest one of what `path` lists (js/router.js openNearestWhenListed).
function nativeNearestPath(path) {
  return `${path}${path.includes("?") ? "&" : "?"}nearest=1`;
}

// "oak tree" or "pubs", as said after "nearest": the nearest link for the species or category of that name, or "" when it
// names neither (the app's search then answers). Reads only fixed lists, so it answers before any data has loaded.
function nativeNearestPathFor(words) {
  const wanted = normalizeSearchText(words);
  const has = (list) => list.some((word) => normalizeSearchText(word) === wanted);
  const guide = TREE_GUIDES.find((entry) => has(nativeSpeciesWords(entry)));
  if (guide) return nativeNearestPath(nativeSpeciesPath(guide));
  // A single category before a group, which shares some words.
  const key = [...FILTER_SUBFILTERS.map((entry) => entry.key), ...FILTER_GROUPS_BY_KEY.keys()].find((entry) => has(nativeCategoryWords(entry)));
  if (key) return nativeNearestPath(nativeCategoryPath(key));
  return has(NATIVE_CATEGORY_WORDS.walks) && walksEnabled() ? nativeNearestPath(WALKS_PAGE_PATH) : "";
}

// "Golden Hill Trail" is also said "Golden Hill"; a short form two walks share is left to the full name.
function nativeWalkSynonyms(walks) {
  const short = (title) => title.replace(/^the\s+/i, "").replace(/\s+(country walk|trail|walk)$/i, "");
  const counts = new Map();
  for (const walk of walks) counts.set(short(walk.title).toLowerCase(), (counts.get(short(walk.title).toLowerCase()) || 0) + 1);
  return new Map(walks.map((walk) => {
    const name = short(walk.title);
    return [walk.id, name !== walk.title && counts.get(name.toLowerCase()) === 1 ? [name] : []];
  }));
}

function nativeWalkEntries() {
  const walks = [...(loadedWalks() || [])];
  if (hasRealLocation()) {
    const { latitude, longitude } = state.userLocation;
    const away = (walk) => distanceMetres(latitude, longitude, walk.start.lat, walk.start.lon);
    walks.sort((a, b) => away(a) - away(b));
  }
  const synonyms = nativeWalkSynonyms(walks);
  return walks.map((walk) => {
    const km = walkLengthKm(walk, distanceMetres);
    return {
      id: walk.id,
      title: walk.title,
      subtitle: ["Walk", walkTownName(walk), km > 0 ? `${km.toFixed(1)} km` : ""].filter(Boolean).join(" · "),
      synonyms: synonyms.get(walk.id),
      icon: iconPath(walk.icon) || "",
    };
  });
}

// Every category and group the reader can browse that has something in it, then every tree-guide species that has trees.
// Each opens the screen the app itself would: the category's own /nearby/<slug>/ page, the Walks list, or the species search.
function nativeCategoryEntries() {
  const has = (key) => NATIVE_OWN_DATA_CATEGORIES.has(key) || state.landmarks.some((place) => matchesPlaceFilter(place, key));
  const entries = [];
  const add = ({ key, label, icon, nouns }) => entries.push({
    path: nativeCategoryPath(key),
    kind: "category",
    title: label,
    one: nouns[0],
    subtitle: "Category",
    icon: iconPath(icon) || "",
    keywords: nativeCategoryWords(key),
    spoken: nativeSpokenWords(label, nativeCategoryWords(key)),
  });
  for (const group of FILTER_GROUPS) {
    const present = group.subfilters.filter((subfilter) => has(subfilter.key));
    // A group of one is its subfilter (Events), listed once.
    if (group.subfilters.length > 1 && present.length) add(group);
    present.forEach(add);
  }
  // Walks are a list, not a filter, and a beta feature: listed only for someone who has them.
  if (walksEnabled() && (loadedWalks() || []).length) {
    entries.push({ path: WALKS_PAGE_PATH, kind: "category", title: "Walks", one: "walk", subtitle: "Category", icon: iconPath("walks-waymarked") || "", keywords: NATIVE_CATEGORY_WORDS.walks, spoken: nativeSpokenWords("Walks", NATIVE_CATEGORY_WORDS.walks) });
  }
  for (const guide of TREE_GUIDES) {
    if (!treeGuideSpeciesTrees(guide.key).length) continue;
    const name = searchSpeciesName(guide);
    entries.push({
      path: nativeSpeciesPath(guide),
      kind: "species",
      title: `${name} trees`,
      one: `${name.toLowerCase()} tree`,
      subtitle: "Tree species",
      icon: iconPath("tree") || "",
      keywords: nativeSpeciesWords(guide),
      spoken: [`${name.toLowerCase()} tree`, name.toLowerCase()],
    });
  }
  return entries;
}

// A "Nearest oak tree" result beside each category and species.
function nativeNearestItems(categories) {
  return categories.map(({ path, one, subtitle, icon, keywords }) => ({
    path: nativeNearestPath(path),
    kind: "nearest",
    title: `Nearest ${one}`,
    subtitle,
    icon,
    keywords: [...keywords, `nearest ${one}`],
  }));
}

// The tagged trees as compact rows, [tag, species index, tree key]: a tag on one tree opens it; a tag on several has no key and
// opens Search for the number (which needs two characters). The shell joins treePath or searchPath with the encoded key or tag.
let nativeTreeTagsCache = null;
function nativeTreeTags() {
  if (nativeTreeTagsCache && nativeTreeTagsCache.source === state.trees) return nativeTreeTagsCache.value;
  const byTag = new Map();
  for (const tree of state.trees) {
    if (!treeIsTagged(tree)) continue;
    const tag = treeTagLabel(tree);
    const id = tag.toLowerCase();
    const guide = treeGuideFor(tree.commonName, tree.latinName);
    const species = guide ? guide.name : tree.commonName || "Veteran tree";
    const seen = byTag.get(id);
    if (!seen) byTag.set(id, { tag, species, key: treeHashKey(tree), shared: false });
    else {
      seen.shared = true;
      if (seen.species !== species) seen.species = "Several trees";
    }
  }
  const species = [];
  const indexes = new Map();
  const rows = [...byTag.values()].map((entry) => {
    if (!indexes.has(entry.species)) indexes.set(entry.species, species.push(entry.species) - 1);
    const row = [entry.tag, indexes.get(entry.species)];
    if (!entry.shared || entry.tag.length < SEARCH_MIN_QUERY_LENGTH) row.push(entry.key);
    return row;
  });
  const value = { treePath: `${NEARBY_PATH}#tree=`, searchPath: `${ROUTE_PATHS[ROUTE_SEARCH]}?q=`, icon: iconPath("tree") || "", species, rows };
  nativeTreeTagsCache = { source: state.trees, value };
  return value;
}

function nativeSpotlightItems(walks, categories) {
  const towns = loadedTowns() || [];
  // By path, not nearest first: moving about must not rewrite the index.
  const items = walks
    .map((walk) => ({ path: walkPagePathFor(walk.id), kind: "walk", title: walk.title, subtitle: walk.subtitle, icon: walk.icon, keywords: NATIVE_CATEGORY_WORDS.walks }))
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .concat(categories.map(({ one, spoken, ...item }) => item), nativeNearestItems(categories));
  const places = new Map();
  // What "Take me to" can name: the same places and ponds (not streams), with where each is.
  const destinations = new Map();
  const destination = (item, rank, { latitude, longitude }) => destinations.set(item.path, { id: item.path, title: item.title, subtitle: item.subtitle, rank, latitude, longitude });
  for (const place of state.landmarks) {
    const name = String(place.name || "").trim();
    // Unnamed things carry their category as their name; bus stops and passing events are left out.
    if (!name || name === place.categoryLabel || place.categoryLabel === "Event" || isBusCategory(place)) continue;
    const path = placePagePath(place) || `${NEARBY_PATH}#${routeParam("place", placeHashKey(place))}`;
    const meta = filterMeta(placeLabelFilterKey(place));
    const town = townForPoint(towns, place.longitude, place.latitude);
    places.set(path, {
      path,
      kind: "place",
      title: placeTitle(place),
      subtitle: [(place.categoryLabel !== "Yes" && place.categoryLabel) || (meta && meta.label) || "Place", town ? town.name : ""].filter(Boolean).join(" · "),
      icon: iconPath(placeIconSlug(place)) || "",
      keywords: [...new Set([...PLACE_FILTER_KEYS].filter((key) => matchesPlaceFilter(place, key)).flatMap((key) => NATIVE_CATEGORY_WORDS[key] || []))],
    });
    destination(places.get(path), nativeFeatureRank(place), place);
  }
  // Ponds, lakes and streams are not places in the data, but are found by name the same way.
  for (const water of state.waterFeatures) {
    const path = `${NEARBY_PATH}#${routeParam("water", waterHashKey(water))}`;
    const pond = water.featureType === "hydrology_area";
    const town = townForPoint(towns, water.longitude, water.latitude);
    places.set(path, {
      path,
      kind: "place",
      title: water.name,
      subtitle: [pond ? "Pond or lake" : "Stream or river", town ? town.name : ""].filter(Boolean).join(" · "),
      icon: iconPath("ponds") || "",
      keywords: pond ? ["pond", "ponds", "lake", "lakes", "water"] : ["stream", "streams", "river", "rivers", "brook", "water"],
    });
    if (pond) destination(places.get(path), 2, water);
  }
  const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    items: items.concat([...places.values()].sort((a, b) => byPath(a.path, b.path))),
    destinations: [...destinations.values()].sort((a, b) => byPath(a.id, b.id)),
  };
}

// Which places may be featured, and which come first with no location: pubs and stations (0), cafés (1), then places to
// visit (2). Null is never featured, though it can still be asked for.
function nativeFeatureRank(place) {
  if (isPubCategory(place) || isTrainCategory(place)) return 0;
  if (isCafeCategory(place)) return 1;
  const visit = ["attraction", "museum"].includes(place.category) || ["leisure", "historic", "monuments"].some((key) => matchesPlaceFilter(place, key));
  return visit ? 2 : null;
}

// How many places still fit among Siri's phrases beside these categories and walks.
function nativeFeaturedRoom(categories, walks) {
  const names = (entries, synonyms) => entries.reduce((total, entry) => total + 1 + synonyms(entry).length, 0);
  const used = names(categories, (entry) => entry.spoken) * NATIVE_PHRASES_PER_CATEGORY_NAME
    + names(walks, (walk) => walk.synonyms) * NATIVE_PHRASES_PER_WALK_NAME + NATIVE_PHRASES_WITHOUT_VALUE;
  return Math.max(0, Math.min(NATIVE_FEATURED_PLACES, NATIVE_PHRASE_BUDGET - used));
}

// Where the featured places were last chosen from, in memory only. Null until they are chosen with a real location.
let nativeFeaturedFrom = null;

// Each accepted fix: far enough from there, the index is sent again. The spot moves at once, so that the fixes that
// follow do not keep putting the send off.
function nativeIndexMoved(latitude, longitude) {
  if (!nativeFeaturedFrom || distanceMetres(latitude, longitude, nativeFeaturedFrom.latitude, nativeFeaturedFrom.longitude) < NATIVE_FEATURED_MOVE_METRES) return;
  nativeFeaturedFrom = { latitude, longitude };
  scheduleNativeIndex();
}

// The ids Siri hears by name: the nearest to the reader's last real location, or, with none yet, those featured last time,
// then pubs and stations first.
function nativeFeaturedIds(destinations, room) {
  const byName = (a, b) => a.rank - b.rank || a.title.localeCompare(b.title, "en") || (a.id < b.id ? -1 : 1);
  const candidates = destinations.filter((entry) => entry.rank !== null).sort(byName);
  if (hasRealLocation()) {
    // The fix itself: the drawn position is still on its way there after a jump.
    const { latitude, longitude } = state.rawUserLocation || state.userLocation;
    nativeFeaturedFrom = { latitude, longitude };
    const away = new Map(candidates.map((entry) => [entry, distanceMetres(latitude, longitude, entry.latitude, entry.longitude)]));
    const ids = candidates.sort((a, b) => away.get(a) - away.get(b)).slice(0, room).map((entry) => entry.id);
    // Stored sorted: the order by distance would say where the reader was.
    try { localStorage.setItem(NATIVE_INDEX_FEATURED_KEY, JSON.stringify([...ids].sort())); } catch {}
    return ids;
  }
  let kept = [];
  try { kept = JSON.parse(localStorage.getItem(NATIVE_INDEX_FEATURED_KEY)) || []; } catch {}
  const last = new Set(kept);
  const ids = candidates.map((entry) => entry.id);
  return [...ids.filter((id) => last.has(id)), ...ids.filter((id) => !last.has(id))].slice(0, room);
}

function nativeIndexSignature(value) {
  const text = JSON.stringify(value);
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${text.length}:${hash}`;
}

// Sends one part of the index only when it differs from what the shell last took. `signed` is what counts as different,
// when not all of the value does.
async function sendNativeIndex(key, value, send, signed = value) {
  const signature = nativeIndexSignature(signed);
  try {
    if (localStorage.getItem(key) === signature) return;
    // Forgotten first: a send that is cut off part way must be sent again, whatever the content is by then.
    localStorage.removeItem(key);
    await send(value);
    localStorage.setItem(key, signature);
  } catch {
    // Not taken (or storage refused): the next change sends it again.
  }
}

async function removeNativeWalks() {
  try {
    if (!localStorage.getItem(NATIVE_INDEX_WALKS_LISTED_KEY)) return;
    // What the shell holds is no longer what was last sent, so the next full send goes even if it matches.
    localStorage.removeItem(NATIVE_INDEX_CATEGORIES_KEY);
    localStorage.removeItem(NATIVE_INDEX_SPOTLIGHT_KEY);
    await Native.siri.removeWalks();
    localStorage.removeItem(NATIVE_INDEX_WALKS_LISTED_KEY);
  } catch {
    // Not taken: the next change asks again.
  }
}

async function syncNativeIndex() {
  // Until the beta answer, the walks, the places and the trees are in, what the shell already has stands.
  if (!Native.siri || !communityFeaturesKnown()) return;
  if (walksEnabled() && !loadedWalks()) return;
  const walks = nativeWalkEntries();
  await sendNativeIndex(NATIVE_INDEX_WALKS_KEY, walks, Native.siri.setWalks);
  // Walks taken away leave at once: the rest of the index waits for the map data.
  if (!walksEnabled()) await removeNativeWalks();
  if (!state.dataLoaded || placeDataIncomplete || !(loadedTowns() || townsRegistry.failed)) return;
  // The places load progressively: the categories and Spotlight wait until all of them are in (walks above do not).
  if (loadStepStatus.get("places") !== "done" || loadStepStatus.get("trees") !== "done" || !state.trees.length) return;
  const categories = nativeCategoryEntries();
  if (walks.length) {
    try { localStorage.setItem(NATIVE_INDEX_WALKS_LISTED_KEY, "1"); } catch {}
  }
  await sendNativeIndex(NATIVE_INDEX_CATEGORIES_KEY, categories.map(({ path, title, spoken }) => ({ id: path, title, synonyms: spoken })), Native.siri.setCategories);
  // The ponds come with the last of the map's layers.
  if (loadStepStatus.get("environment") === "done") {
    const { items, destinations } = nativeSpotlightItems(walks, categories);
    await sendNativeIndex(NATIVE_INDEX_SPOTLIGHT_KEY, items, Native.siri.setSpotlight);
    const places = destinations.map(({ id, title, subtitle }) => ({ id, title, subtitle }));
    const featured = nativeFeaturedIds(destinations, nativeFeaturedRoom(categories, walks));
    // Only another set of places, or of featured ones, is sent again: not their order as the reader moves.
    await sendNativeIndex(NATIVE_INDEX_PLACES_KEY, { places, featured }, Native.siri.setPlaces, { places, featured: [...featured].sort() });
  }
  // Last: indexing the trees takes longest.
  await sendNativeIndex(NATIVE_INDEX_TREES_KEY, nativeTreeTags(), Native.siri.setTrees);
}

let nativeIndexTimer = 0;
// One at a time, so two sends of one part never overlap in the shell.
let nativeIndexQueue = Promise.resolve();
function scheduleNativeIndex() {
  if (!Native.siri) return;
  clearTimeout(nativeIndexTimer);
  nativeIndexTimer = setTimeout(() => { nativeIndexQueue = nativeIndexQueue.then(syncNativeIndex).catch((error) => console.error(error)); }, NATIVE_INDEX_DELAY_MS);
}
