// Epping Forest Finds — plaque collections and cleared patches (see spec/spec-community.md, "Plaque collections and
// cleared patches"). Loaded after points-hud.js and before badge-moment.js, which shows the cards these produce.
// "Found" means a Community Verify by this walker; nothing counts by proximity. Everything is kept on this device only
// (per account, through communityScoped); nothing here is sent anywhere or touches a score or a report.
//
// Plaque collections: the sets are derived from the loaded places (a folklore entry that has a `plaque`), by the area in
// its address, so nothing is hard-coded. A plaque counts when this walker's local log holds a place verify
// (OPEN_CONFIRMED) for it that is not far. Earned collections stick (ff-community-collections-v1) even if a later report
// replaces the log slot or the data set grows. Cleared patch: a smaller moment (no badge) when a tree verified from nearby
// completes every tree within 200 m, with at least 5; the trees of a celebrated patch are kept (ff-community-patches-v1).
const COLLECTIONS_KEY = "ff-community-collections-v1";
const COLLECTIONS_PATCH_KEY = "ff-community-patches-v1";
const PATCH_RADIUS_METRES = 200;
const PATCH_MIN_TREES = 5;

// `area` is matched against the town in a place's address; null means every plaque.
const COLLECTIONS = [
  { id: "loughton-plaque-hunter", art: true, area: "loughton", name: "Loughton plaque hunter", label: "Loughton plaques", how: "You've checked every plaque in Loughton.", icon: "check" },
  { id: "epping-plaque-hunter", art: true, area: "epping", name: "Epping plaque hunter", label: "Epping plaques", how: "You've checked every plaque in Epping.", icon: "check" },
  { id: "plaque-completist", art: true, area: null, name: "Plaque completist", label: "Forest plaques", how: "You've checked every plaque in the Forest.", icon: "shield" },
];

// --- Pure helpers (no DOM, no storage) ---

// "Loughton" or "Epping" when the last part of the address (before any postcode) names that town, else null.
function collectionAreaOf(address) {
  const parts = String(address || "").split(",").map((s) => s.trim()).filter(Boolean);
  const last = parts.length ? parts[parts.length - 1].replace(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i, "").trim().toLowerCase() : "";
  return COLLECTIONS.some((c) => c.area === last) ? last : null;
}

// Every key a place could have in the log: its own, and the ids it was merged from.
function collectionPlaceKeys(place, keyOf) {
  const ids = [place, ...(Array.isArray(place.aliasIds) ? place.aliasIds.map((id) => ({ id })) : [])];
  return ids.map((p) => keyOf(p));
}

// The sets to complete: { [collectionId]: [ [keys of plaque 1], [keys of plaque 2], ... ] }, from the places given.
function collectionSets(places, keyOf) {
  const sets = {};
  for (const c of COLLECTIONS) sets[c.id] = [];
  for (const place of Array.isArray(places) ? places : []) {
    if (!place || !place.folklorePlaque) continue;
    const keys = collectionPlaceKeys(place, keyOf);
    const area = collectionAreaOf(place.address);
    for (const c of COLLECTIONS) if (c.area === null || c.area === area) sets[c.id].push(keys);
  }
  return sets;
}

const collectionVerified = (entry) => Boolean(entry) && entry.status === "OPEN_CONFIRMED" && !entry.far && !entry.failed;

// { [collectionId]: { done, total } } for the log `local`.
function collectionProgress(sets, local) {
  const progress = {};
  for (const c of COLLECTIONS) {
    const plaques = (sets && sets[c.id]) || [];
    progress[c.id] = { done: plaques.filter((keys) => keys.some((k) => collectionVerified(local && local[k]))).length, total: plaques.length };
  }
  return progress;
}

// Collection ids complete now (a collection with nothing in it is never complete).
function collectionsComplete(progress) {
  return COLLECTIONS.filter((c) => progress[c.id] && progress[c.id].total > 0 && progress[c.id].done >= progress[c.id].total).map((c) => c.id);
}

// Earned stays earned: what was stored plus what is complete now, in a stable order.
function collectionsSticky(stored, complete) {
  const keep = new Set([...(Array.isArray(stored) ? stored : []), ...(Array.isArray(complete) ? complete : [])]);
  return COLLECTIONS.map((c) => c.id).filter((id) => keep.has(id));
}

function collectionBadge(id) {
  const c = COLLECTIONS.find((x) => x.id === id);
  return c ? { id: c.id, name: c.name, how: c.how, icon: c.icon, art: c.art === true } : null;
}

// The progress lines shown on the Community screen, or [] to show nothing: none until at least one plaque is checked.
function collectionProgressLines(progress, earned = []) {
  if (!COLLECTIONS.some((c) => progress[c.id] && progress[c.id].total > 0 && (progress[c.id].done > 0 || earned.includes(c.id)))) return [];
  return COLLECTIONS.filter((c) => progress[c.id] && progress[c.id].total > 0).map((c) => ({ id: c.id, text: `${c.label} ${progress[c.id].done} of ${progress[c.id].total}` }));
}

// The cleared-patch decision. `tree` is the tree just verified, `trees` the loaded trees ({ recordNumber, latitude,
// longitude }), `local` the log, `celebrated` the record numbers of patches already celebrated. A tree counts when its latest
// local entry is a verify that is not far. Returns { cleared, records }: the record numbers of the patch when cleared.
function patchClearedDecision({ tree, trees, local, celebrated = [], radius = PATCH_RADIUS_METRES, min = PATCH_MIN_TREES }) {
  const none = { cleared: false, records: [] };
  if (!tree || !Array.isArray(trees) || !trees.length) return none;
  const recordOf = (t) => { const id = t.recordNumber ?? t.id; return id == null ? null : String(id); };
  const here = recordOf(tree);
  // Guard 1: the tree that triggered this is already part of a celebrated patch.
  if (here === null || (Array.isArray(celebrated) ? celebrated : []).map(String).includes(here)) return none;
  const lat = Number(tree.latitude);
  const lon = Number(tree.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return none;
  const dLat = radius / 111000;
  const dLon = radius / (111000 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  const records = [];
  for (const other of trees) {
    const olat = Number(other.latitude);
    const olon = Number(other.longitude);
    if (!Number.isFinite(olat) || !Number.isFinite(olon) || Math.abs(olat - lat) > dLat || Math.abs(olon - lon) > dLon) continue;
    if (distanceMetres(lat, lon, olat, olon) > radius) continue;
    const rn = recordOf(other);
    if (rn === null) continue;
    const entry = local && local[`tree:${rn}`];
    if (!entry || entry.status !== "VERIFIED" || entry.far) return none;
    records.push(rn);
  }
  if (!records.includes(here)) return none;
  return records.length >= min ? { cleared: true, records } : none;
}

// --- Storage ---

function collectionsRead() {
  try {
    const raw = JSON.parse(localStorage.getItem(communityScoped(COLLECTIONS_KEY)));
    return raw && typeof raw === "object" && Array.isArray(raw.earned) ? raw : null;
  } catch { return null; }
}

function collectionsWrite(record) {
  try { localStorage.setItem(communityScoped(COLLECTIONS_KEY), JSON.stringify(record)); } catch {}
}

function collectionPatchesRead() {
  try {
    const raw = JSON.parse(localStorage.getItem(communityScoped(COLLECTIONS_PATCH_KEY)));
    return raw && typeof raw === "object" && Array.isArray(raw.records) ? raw.records.map(String) : [];
  } catch { return []; }
}

function collectionPatchesAdd(records) {
  const next = [...new Set([...collectionPatchesRead(), ...records.map(String)])];
  try { localStorage.setItem(communityScoped(COLLECTIONS_PATCH_KEY), JSON.stringify({ records: next })); } catch {}
}

// The plaque sets from the loaded places; { ready: false } until the folklore data (and so any plaque) is loaded. Never fetches.
function collectionsLoaded() {
  const places = typeof state !== "undefined" && Array.isArray(state.landmarks) ? state.landmarks : [];
  const sets = collectionSets(places, (p) => `place:${placeHashKey(p)}`);
  return { ready: sets["plaque-completist"].length > 0, sets };
}

// The collections earned on this device: stored ones plus any complete now (written when that grows what is stored).
// Before a first record exists (and until the data is loaded) nothing is written; see collectionsSeed.
function collectionsEarned() {
  const stored = collectionsRead();
  const { ready, sets } = collectionsLoaded();
  const complete = ready ? collectionsComplete(collectionProgress(sets, communityReadLocal())) : [];
  const earned = collectionsSticky(stored && stored.earned, complete);
  // The write is here (not a separate step) so a collection seen complete is kept the moment it is seen, before a later report can replace its log slot.
  if (stored && earned.length !== stored.earned.length) collectionsWrite({ earned });
  return stored ? earned : [];
}

// A device with no collections record takes one with whatever is already complete, silently (also marked as celebrated),
// so only collections completed afterwards get a card. Waits for the plaque data; never fetches it.
function collectionsSeed() {
  if (collectionsRead()) return;
  const { ready, sets } = collectionsLoaded();
  if (!ready) return;
  const earned = collectionsComplete(collectionProgress(sets, communityReadLocal()));
  collectionsWrite({ earned });
  if (earned.length && typeof badgeMomentRead === "function") {
    const celebrated = badgeMomentRead();
    if (celebrated) badgeMomentWrite({ ...celebrated, badges: [...new Set([...celebrated.badges, ...earned])] });
  }
}

// The Community screen's lines (HTML), or "" when there is nothing to show.
function collectionsProgressHtml() {
  try {
    if (!communityEnabled()) return "";
    const { ready, sets } = collectionsLoaded();
    if (!ready) return "";
    const lines = collectionProgressLines(collectionProgress(sets, communityReadLocal()), collectionsRead() ? collectionsRead().earned : []);
    if (!lines.length) return "";
    return `<ul class="community-collections-list">${lines.map((l) => `<li data-collection="${l.id}">${escapeHtml(l.text)}</li>`).join("")}</ul><p class="community-collections-note">Plaque checks are kept on this device.</p>`;
  } catch { return ""; }
}

// --- Cleared patch ---

// Patches decided but not yet shown (in memory: the card waits for the points celebration and any other card). Each is
// tagged with the account scope it was decided for, so another account of the same page load never shows or records it.
const collectionsPatchPending = [];

// Called after a report is saved on the device. When it is a tree verified from nearby that clears its patch, queues the card.
function collectionsNoteReport(target, entry) {
  try {
    if (!entry || entry.status !== "VERIFIED" || entry.far || !/^tree:/.test(String(target))) return;
    if (typeof badgeMomentAllowed === "function" && !badgeMomentAllowed()) return;
    const trees = typeof state !== "undefined" && Array.isArray(state.trees) ? state.trees : [];
    const rn = String(target).slice(5);
    const tree = trees.find((t) => String(t.recordNumber ?? t.id) === rn);
    const decision = patchClearedDecision({ tree, trees, local: communityReadLocal(), celebrated: collectionPatchesRead() });
    if (!decision.cleared) return;
    const scope = communityScoped(COLLECTIONS_PATCH_KEY);
    if (!collectionsPatchPending.some((p) => p.tree === rn && p.scope === scope)) collectionsPatchPending.push({ kind: "patch", tree: rn, records: decision.records, scope });
    if (typeof badgeMomentSchedule === "function") badgeMomentSchedule();
  } catch {}
}

// The pending patch moments not yet celebrated, in the order they were cleared.
function collectionsPendingPatches() {
  // Guard 3: the records are re-read here, so a patch another tab celebrated meanwhile is not shown again.
  const done = new Set(collectionPatchesRead());
  const scope = communityScoped(COLLECTIONS_PATCH_KEY);
  return collectionsPatchPending.filter((p) => p.scope === scope && !done.has(p.tree));
}

function collectionsPatchCelebrated(moment) {
  collectionPatchesAdd(moment.records);
  const scope = communityScoped(COLLECTIONS_PATCH_KEY);
  const i = collectionsPatchPending.findIndex((p) => p.tree === moment.tree && p.scope === scope);
  if (i >= 0) collectionsPatchPending.splice(i, 1);
}
