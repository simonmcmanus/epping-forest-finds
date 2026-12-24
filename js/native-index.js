// Epping Forest Finds — what the iPhone app hands to Siri, Shortcuts and Spotlight (spec/spec-native.md "Siri, Shortcuts and
// Spotlight"): the walks Siri can start, nearest first, and the walks and named places Spotlight lists. Every tree is left out.
//
// A classic script loaded before js/app.js (see app.html). Talks to the shell only through Native.siri, which is null
// everywhere but the iPhone app, so on the web nothing here does anything.

const NATIVE_INDEX_WALKS_KEY = "ff-native-walks-v1";
const NATIVE_INDEX_SPOTLIGHT_KEY = "ff-native-spotlight-v1";
const NATIVE_INDEX_DELAY_MS = 2000;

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

function nativeSpotlightItems(walks) {
  const towns = loadedTowns() || [];
  const items = walks.map((walk) => ({ path: walkPagePathFor(walk.id), kind: "walk", title: walk.title, subtitle: walk.subtitle, icon: walk.icon }));
  const places = new Map();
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
    });
  }
  return items.concat([...places.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)));
}

function nativeIndexSignature(value) {
  const text = JSON.stringify(value);
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${text.length}:${hash}`;
}

// Sends one part of the index only when it differs from what the shell last took.
async function sendNativeIndex(key, value, send) {
  const signature = nativeIndexSignature(value);
  try {
    if (localStorage.getItem(key) === signature) return;
    await send(value);
    localStorage.setItem(key, signature);
  } catch {
    // Not taken (or storage refused): the next change sends it again.
  }
}

async function syncNativeIndex() {
  // Until the beta answer, the walks and the places are in, what the shell already has stands.
  if (!Native.siri || !communityFeaturesKnown()) return;
  if (walksEnabled() && !loadedWalks()) return;
  const walks = nativeWalkEntries();
  await sendNativeIndex(NATIVE_INDEX_WALKS_KEY, walks, Native.siri.setWalks);
  if (!state.dataLoaded || placeDataIncomplete || !(loadedTowns() || townsRegistry.failed)) return;
  await sendNativeIndex(NATIVE_INDEX_SPOTLIGHT_KEY, nativeSpotlightItems(walks), Native.siri.setSpotlight);
}

let nativeIndexTimer = 0;
function scheduleNativeIndex() {
  if (!Native.siri) return;
  clearTimeout(nativeIndexTimer);
  nativeIndexTimer = setTimeout(() => { syncNativeIndex().catch((error) => console.error(error)); }, NATIVE_INDEX_DELAY_MS);
}
