// The walk screen: its markup, render, progress actions, checkpoints and map framing. Loaded before js/app.js, which
// calls wireWalkCheckpointRetry() as part of its own wiring. Sharing lives in js/walk-share.js.

// --- The walk screen (a walk is a quest) -------------------------------------------------------------------------------
// A walk opens as its own screen: state.selected = { type: "walk", item: null, walkId, stopIndex, complete }. It has no map item, so
// the pins' selection code (which reads `selected.item`) never sees it; its address is /walks/<id> (like a
// place with no page of its own). Three views of one screen: the walk (stops, the coins badge, Start / Continue), the compact panel
// at a stop (`stopIndex` set) and the walk-complete card (`complete`). On this screen reaching a stop is the reader's own tap
// ("I'm here"). The phone apps' watch apps also check a stop in by themselves, using the watch's GPS; that arrives here as a
// check-in (see "The watch" below). Progress is js/walk-progress.js, and coins are worked out from it.

function walkScreen() {
  const selected = state.selected;
  return selected && selected.type === "walk" ? selected : null;
}

function walkProgressOf(walk) {
  return progressFor(walk.id, walk.stops.length);
}

function walkCoinIconHtml() {
  try { return `<img class="walk-coin-img" src="${pointsCurrencyImageSrc("front", 32)}" alt="" width="22" height="22">`; } catch { return ""; }
}

function walkTownName(walk) {
  const town = loadedTownBySlug(walk.town);
  return town ? town.name : "";
}

// "Loughton station · 0.6 km · 8 min walk" from where the reader really is; nothing without a real location (the town centre is
// not "from you").
function walkStartLineText(walk) {
  if (!hasRealLocation()) return "";
  const metres = distanceMetres(state.userLocation.latitude, state.userLocation.longitude, walk.start.lat, walk.start.lon);
  if (!Number.isFinite(metres)) return "";
  if (tooFarToWalk()) return walk.start.name;
  return `${walk.start.name} · ${formatDistance(metres)} · ${formatWalkTime(metres).replace(/^~/, "")}`;
}


let walkRewardState = null;
let walkRewardTimer = null;
function walkRewardFor(walk) {
  return walkRewardState && walkRewardState.walkId === walk.id ? walkRewardState : null;
}
function clearWalkRewardState() {
  clearTimeout(walkRewardTimer);
  walkRewardTimer = null;
  walkRewardState = null;
}
function showWalkRewardState({ walkId, stopIndex = null, checkpointIds = [] }) {
  clearWalkRewardState();
  walkRewardState = { walkId, stopIndex, checkpointIds: [...checkpointIds] };
  walkRewardTimer = setTimeout(() => {
    const screen = walkScreen();
    const sameWalk = screen && screen.walkId === walkId;
    walkRewardTimer = null;
    walkRewardState = null;
    if (sameWalk) renderWalkScreen({ inPlace: true });
  }, 900);
}

// A veteran-tree checkpoint shows the same tree facts as the tree's own page, read from the loaded register by record number. Empty
// until the register has loaded (the panel then shows today's fact box, and the loader redraws it when the trees land).
function walkCheckpointTreeHtml(cp) {
  const feature = cp && cp.feature;
  if (!feature || feature.type !== "veteran-tree" || feature.recordNumber == null || !Array.isArray(state.trees)) return "";
  const tree = state.trees.find((item) => String(item.recordNumber) === String(feature.recordNumber));
  return tree ? treeCheckpointDetailsHtml(tree) : "";
}

// The tree page's own check card (community.js communityTreeCheckHtml, one card, with the walk-then-Verify prompt) for a checkpoint that
// earns a coin; it leads the checkpoint card, above the facts. A bend or landmark, or an untagged tree, has no card.
function walkCheckpointVerifyHtml(cp, options) {
  const feature = cp && cp.feature;
  if (!feature || feature.type !== "veteran-tree" || feature.recordNumber == null || !Array.isArray(state.trees) || typeof communityTreeCheckHtml !== "function") return "";
  const tree = state.trees.find((item) => String(item.recordNumber) === String(feature.recordNumber));
  return tree && treeIsTagged(tree) ? communityTreeCheckHtml(tree, options) : "";
}

// The register tree a tree stop stands at, or null (any other stop, or the register has not loaded: the loader redraws when it lands).
function walkStopTree(stop) {
  return stop && stop.tree != null && Array.isArray(state.trees) ? state.trees.find((item) => String(item.recordNumber) === String(stop.tree)) || null : null;
}

// The age sentence that ends a tree stop's description: the tree page's own estimate, so the two can never disagree.
function walkStopAgeText(stop) {
  const tree = walkStopTree(stop);
  const age = tree ? estimateTreeAgeFromGirth(tree) : null;
  return age ? `Estimated age: ${age}.` : "";
}

// A tree stop's monarch box: the tree page's age and girth card with its history badge.
function walkStopTreeStoryHtml(stop) {
  const tree = walkStopTree(stop);
  const story = tree ? treeDetailParts(tree).measurementStoryHtml : "";
  return story ? `<div class="tree-embedded">${story}</div>` : "";
}

// A tree stop's way to its tree: the standard tile, linking to the tree's own page. The tag is in the stop's name; this says which
// tree opens. Empty for any other stop.
function walkStopTreeLinkHtml(walk, stopIndex) {
  const cp = walkTreeStopCheckpoint(walk, stopIndex);
  if (!cp) return "";
  const recordNumber = cp.feature.recordNumber;
  const tree = Array.isArray(state.trees) ? state.trees.find((item) => String(item.recordNumber) === String(recordNumber)) : null;
  const girth = tree && Number(tree.girthMetres) > 0 ? `girth ${tree.girthMetres} m` : "";
  const iconHtml = (tree && treeSpeciesIconHtml(tree.commonName, tree.latinName, "app-icon")) || appIconHtml("tree", "app-icon");
  return `<ul class="nearest-list related-cards walk-tree-link"><li>${nearestTileHtml({
    tag: "a", href: `/nearby#tree=${treeHashKey(tree || { recordNumber })}`, classes: "nearby-link", iconHtml,
    name: "Open this tree", metaParts: [tree ? escapeHtml(tree.commonName || "Veteran tree") : "Veteran tree", girth],
  })}</li></ul>`;
}

// The walk's coin trees: its checkpoints (none until they load) and its tree stops (known from the walk itself).
function walkCoinList(walk) {
  return walkCoinCheckpoints(walk, walkCheckpointsData ? checkpointsFor(walk.id, walkCheckpointsData) : []);
}

// A curated walk's one list (stops and tree checkpoints in order along the route, numbered 1..N: walkJourneyItems), or null while
// it has no checkpoints to merge (a trail walk, or the data not loaded yet). `fetch: false` never asks for the data.
// Kept per walk until the walk object or the loaded checkpoint data changes, so the cards and screens do not re-project stops on every render.
const walkJourneyMemo = new Map();
function walkJourneyFor(walk, { fetch = true } = {}) {
  if (!walk || walk.routeKind) return null;
  if (fetch) ensureWalkCheckpointsLoaded();
  if (!walkCheckpointsData) return null;
  const hit = walkJourneyMemo.get(walk.id);
  if (hit && hit.walk === walk && hit.data === walkCheckpointsData) return hit.journey;
  const journey = walkJourneyOf(walk, checkpointsFor(walk.id, walkCheckpointsData));
  walkJourneyMemo.set(walk.id, { walk, data: walkCheckpointsData, journey });
  return journey;
}
// How many stops the walk shows: the merged list's length, else its own stops.
function walkJourneyCount(walk) {
  const journey = walkJourneyFor(walk);
  return journey ? journey.length : walk.stops.length;
}
// The walk's progress counted over the merged list (a card's ring): reached stops plus ticked trees. Whether the walk is complete
// is still the real stops alone.
function walkJourneyProgress(walk, progress) {
  const journey = walkJourneyFor(walk);
  if (!journey) return progress;
  const reachedIds = readWalkCheckpoints()[walk.id] || [];
  const trees = journey.filter((item) => item.kind === "checkpoint" && reachedIds.includes(checkpointId(item.cp))).length;
  return { ...progress, count: progress.count + trees, total: journey.length };
}
function walkJourneyDetail(walk, reward) {
  const journey = walkJourneyFor(walk);
  return journey ? { items: journey, reachedIds: readWalkCheckpoints()[walk.id] || [], justReachedIds: reward ? reward.checkpointIds : [], earnedIds: walkCheckpointEarnedIds(walk) } : null;
}

function walkScreenHtml(walk, screen) {
  const progress = walkProgressOf(walk);
  const pace = walkingDistanceToMetres(1);
  const summary = walkSummaryText(walk, distanceMetres, pace, walkJourneyCount(walk));
  const iconHtml = appIconHtml(walk.icon, "app-icon walk-panel-icon");
  const reward = walkRewardFor(walk);
  const recorded = !Number.isInteger(screen.stopIndex) && walkHighlightedCheckpoint === null ? walkRecordingResult(walk, screen) : null;
  if (screen.complete || recorded) {
    const next = nextWalkAfter(loadedWalks() || [], walk, walkProgressOf);
    return walkCompleteMarkup({
      walk, progress, summary, iconHtml, next, recorded, recordingHtml: walkRecordingRowHtml(),
      checkpointCoins: walkCheckpointCoinsNow(walk),
      nextProgress: next ? walkProgressOf(next) : null,
      nextIconHtml: next ? appIconHtml(next.icon, "app-icon walk-next-icon") : "",
    }, escapeHtml);
  }
  // A checkpoint opened from its row shows its own panel, with the same "Did you know" box a stop has.
  if (walkHighlightedCheckpoint !== null && !Number.isInteger(screen.stopIndex)) {
    const cp = checkpointsFor(walk.id, walkCheckpointsData || { checkpoints: [] }).find((item) => item.order === walkHighlightedCheckpoint);
    if (cp) {
      const reachedIds = readWalkCheckpoints()[walk.id] || [];
      return walkCheckpointPanelMarkup(walk, cp, reachedIds.includes(`${walk.id}#${cp.order}`), escapeHtml, walkCoinIconHtml(), { checkpoints: checkpointsFor(walk.id, walkCheckpointsData), reachedIds, journey: walkJourneyFor(walk), progress, placesHtml: walkPartOfHtml(walk, false), justReachedIds: reward ? reward.checkpointIds : [], earnedIds: walkCheckpointEarnedIds(walk), treeDetailsHtml: walkCheckpointTreeHtml(cp), verifyHtml: walkCheckpointVerifyHtml(cp), recordingHtml: walkRecordingRowHtml() });
    }
  }
  if (Number.isInteger(screen.stopIndex)) {
    const stopTree = walkTreeStopCheckpoint(walk, screen.stopIndex);
    return walkStopPanelMarkup({ earnedIds: walkCheckpointEarnedIds(walk), coinIconHtml: walkCoinIconHtml(), verifyHtml: stopTree ? walkCheckpointVerifyHtml(stopTree, { stop: true }) : "", treeLinkHtml: walkStopTreeLinkHtml(walk, screen.stopIndex), treeStoryHtml: walkStopTreeStoryHtml(walk.stops[screen.stopIndex]), walk, progress, stopIndex: screen.stopIndex, distanceMetres: walkStopDistance(walk, screen.stopIndex), fixTrusted: walkFixCurrentlyTrusted(), placesHtml: walkPartOfHtml(walk, false), justReached: Boolean(reward && reward.stopIndex === screen.stopIndex), journey: walkJourneyFor(walk), reachedCheckpointIds: readWalkCheckpoints()[walk.id] || [], recordingHtml: walkRecordingRowHtml() }, escapeHtml);
  }
  return walkDetailMarkup({ walk, progress, summary, stats: walkStatTiles(walk, distanceMetres, pace, walkJourneyCount(walk)), startLine: walkStartLineText(walk), coinIconHtml: walkCoinIconHtml(), checkpointCoinTotal: walkCheckpointCoinTotalFor(walk), checkpointCoinsEarned: walkCheckpointCoinsNow(walk), shareIconHtml: SHARE_ICON_SVG, checkpointsHtml: walkCheckpointsScreenHtml(walk), journey: walkJourneyDetail(walk, reward), partOfHtml: walkPartOfHtml(walk), filterChipsHtml: filterRailHtml(), nearbyHtml: walkNearbyHtml(walk), otherWalksHtml: walkOtherWalksHtml(walk), justReachedStopIndex: reward ? reward.stopIndex : null, earnedIds: walkCheckpointEarnedIds(walk), recordingHtml: walkRecordingOverviewHtml(walk, screen), lockRowHtml: typeof walkLockRowHtml === "function" ? walkLockRowHtml(walk) : "" }, escapeHtml);
}

// The Nearby cards (Nearest, Related) for the walk's start, under the stops, the same cards a place page ends with.
function walkNearbyHtml(walk) {
  const start = walk.start || walk.stops[0];
  if (!start) return "";
  return nearbySectionsHtml({ latitude: start.lat, longitude: start.lon, name: start.name });
}

// The foot of the walk overview: up to three other walks nearest this one's start (the walks list's own tiles), then a link to
// every walk, so a reader on a walk can jump to a neighbour or get back to the list.
function walkOtherWalksHtml(walk) {
  if (!walksEnabled()) return "";
  const start = walk.start || walk.stops[0];
  const pool = (typeof loadedWalks === "function" && loadedWalks()) || [];
  const others = start ? walksByStartDistance(pool.filter((item) => item.id !== walk.id && !isStartOnlyWalk(item)), { latitude: start.lat, longitude: start.lon }, distanceMetres, null).slice(0, 3) : [];
  const list = others.length ? `<section class="walk-other-walks" aria-labelledby="walk-other-walks-heading"><h3 class="detail-section-heading" id="walk-other-walks-heading">Other walks nearby</h3><ul class="walk-list">${others.map(({ walk: other }) => walkCardTileHtml(other)).join("")}</ul></section>` : "";
  return `${list}${listCtaMarkup({ href: "/walks", label: "Show all walks", iconHtml: appIconHtml("walks-waymarked", "app-icon"), attrs: "data-all-walks" })}`;
}

// The places the walk goes through: standard place tiles on the walk page (heading), a row of town shields at the bottom of every stop and checkpoint panel: the towns the walk goes through, the starting town first, each linking to that town's place page.
function walkPartOfHtml(walk, heading = true) {
  const slugs = (walk.towns && walk.towns.length ? walk.towns : [walk.town]).filter(Boolean);
  return walkPlacesMarkup(slugs.map((slug) => loadedTownBySlug(slug)).filter(Boolean)
    .map((town) => ({ slug: town.slug, name: town.name, tagline: townTagline(town), iconHtml: appIconHtml(townButtonIconName(town.signpost) || town.icon || "nearby", heading ? "app-icon" : "app-icon walk-place-shield-icon"), href: townPagePathFor(town.slug) })), escapeHtml, { heading, tile: (town) => townRowMarkup(town, escapeHtml) });
}

// Checkpoints for a trail walk, from data/walk-checkpoints.json (fetched once, on first need). Nothing is shown until it has loaded.
let walkCheckpointsData = null;
let walkCheckpointsRequested = false;
let walkCheckpointsRequest = null;
let walkCheckpointsRetryAt = 0;
let walkCheckpointsFailures = 0;
// Returns the request under way, for a caller that must wait for it (it never rejects); otherwise nothing.
function ensureWalkCheckpointsLoaded() {
  if (walkCheckpointsData || typeof fetch !== "function") return;
  if (walkCheckpointsRequested) return walkCheckpointsRequest;
  // After a failure wait before asking again (10 s, doubling to 5 min), so an offline walk screen does not refetch on every render.
  if (Date.now() < walkCheckpointsRetryAt) return;
  walkCheckpointsRequested = true;
  walkCheckpointsRequest = fetchMapData(WALK_CHECKPOINTS_URL, undefined, 15000).then((response) => {
    if (!response.ok) throw new Error("walk checkpoints unavailable");
    return response.json();
  }).then((data) => {
    walkCheckpointsData = typeof communityCheckpointsAtMovedPositions === "function" ? communityCheckpointsAtMovedPositions(data, state.trees) : data;
    walkCheckpointsFailures = 0;
    // A shared #checkpoint-<n> the walk has no such tree for is the walk itself.
    const open = walkScreen();
    const openWalkData = open && loadedWalkById(open.walkId);
    if (open && Number.isInteger(open.checkpoint) && openWalkData && !walkCheckpointOrderValid(openWalkData, open.checkpoint)) {
      open.checkpoint = null;
      walkHighlightedCheckpoint = null;
      replaceUrlWithCurrentScreenRoute();
    }
    if (data && walkScreen()) renderWalkScreen({ inPlace: true });
    // "Your walks" on the Community page counts the merged list once the checkpoints are here.
    else if (data && communityScreenOpen() && typeof communityRenderContributions === "function") communityRenderContributions();
    // Only walk tiles carry the coin chip these figures fill in: with none on screen, a redraw would only rebuild a list that cannot change.
    else if (data && document.querySelector(".walk-card")) {
      // A whole-screen slide still running (Back to the Walks list) is not cut short by the redraw: the figures fill in as it lands.
      const redraw = () => { if (document.querySelector(".walk-card")) refreshAfterLateData(); };
      if (typeof screenSlideRunning === "function" && screenSlideRunning()) setTimeout(redraw, motionToken("--motion-slow", 280) + 60);
      else redraw();
    }
  }).catch(() => {
    walkCheckpointsRequested = false;
    walkCheckpointsFailures += 1;
    walkCheckpointsRetryAt = Date.now() + walkCheckpointRetryDelay(walkCheckpointsFailures);
  });
  return walkCheckpointsRequest;
}

// Signal is back: forget the backoff and, if a walk screen is open, ask for the checkpoints again straight away.
function wireWalkCheckpointRetry() {
  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("online", () => {
      walkCheckpointsRetryAt = 0;
      walkCheckpointsFailures = 0;
      if (!walkCheckpointsData && walkScreen()) ensureWalkCheckpointsLoaded();
    });
  }
}

// The checkpoints of this walk whose coin is earned: the walker verified the tree (a near VERIFIED report in this device's
// community log, the one Your Finds lists). Reaching the checkpoint alone pays nothing, so it does not count.
function walkCheckpointEarnedIds(walk) {
  if (typeof communityReadLocal !== "function") return [];
  return checkpointEarnedIds(walkCoinList(walk), communityReadLocal());
}
// How many of those coins rest on a verify brought over from another device: the Watch does not celebrate them.
function walkCheckpointBroughtCoins(walk) {
  if (typeof communityReadLocal !== "function") return 0;
  const brought = Object.fromEntries(Object.entries(communityReadLocal()).filter(([, entry]) => entry && (entry.counted || entry.remote)));
  const checkpoints = walkCoinList(walk);
  return checkpointCoinsEarned(checkpoints, checkpointEarnedIds(checkpoints, brought), walk.id);
}
// Called when a tree is verified (js/community.js): an open walk screen redraws so that checkpoint's coin shows as earned.
function walkCheckpointVerified(key) {
  const screen = walkScreen();
  const open = screen && loadedWalkById(screen.walkId);
  if (screen && (walkCheckpointsData || (open && walkCoinCheckpoints(open, []).length))) return renderWalkScreen({ inPlace: true });
  if (typeof walkLockSync === "function") walkLockSync();
  publishWatchedCoin(key);
}
// A watch stops following a walk this long after it was last sent (WalkState.staleAfterMs, ForestWatch/WalkLogic.swift;
// STALE_AFTER_MS in the Wear OS app's WalkState.java).
const WATCH_STALE_MS = 12 * 60 * 60 * 1000;
// A tree verified away from the walk screen: if it pays a coin on the walk the Watch still follows, the Watch hears of it now.
function publishWatchedCoin(key) {
  if (typeof Native === "undefined" || !Native.watch || !(Date.now() - Native.watch.activeAt <= WATCH_STALE_MS)) return;
  const publish = () => {
    if (!walkCheckpointsData) return;
    const walk = loadedWalkById(Native.watch.walkId);
    const pays = (cp) => checkpointEarnsCoin(cp) && `tree:${cp.feature.recordNumber}` === key;
    if (walk && walkCoinList(walk).some(pays)) publishWalkSnapshot(walk, { coinOnly: true });
  };
  // Just relaunched, the walk's trees may not have been asked for yet.
  if (walkCheckpointsData) publish();
  else Promise.resolve(ensureWalkCheckpointsLoaded()).then(publish);
}
// Coins from this walk's checkpoints the server has paid (or will pay) for verified trees, for the summary.
function walkCheckpointCoinsNow(walk) {
  ensureWalkCheckpointsLoaded();
  return checkpointCoinsEarned(walkCoinList(walk), walkCheckpointEarnedIds(walk), walk.id);
}
// The coins this walk's checkpoints and tree stops can pay in all (checkpoints count once they load): the one figure the tile and the stage page share.
function walkCheckpointCoinTotalFor(walk) {
  ensureWalkCheckpointsLoaded();
  return walkCheckpointCoinTotal(walkCoinList(walk));
}
function walkCheckpointsScreenHtml(walk) {
  ensureWalkCheckpointsLoaded();
  if (!walkCheckpointsData) return "";
  const list = checkpointsFor(walk.id, walkCheckpointsData);
  const reached = readWalkCheckpoints()[walk.id] || [];
  const reward = walkRewardFor(walk);
  return walkCheckpointsMarkup(walk, list, reached, escapeHtml, walkCoinIconHtml(), { justReachedIds: reward ? reward.checkpointIds : [], earnedIds: walkCheckpointEarnedIds(walk) });
}
// Ticks checkpoints of the walk on screen as the reader comes within reach of them, then redraws the screen if any were ticked.
function tickOpenWalkCheckpoints(latitude, longitude) {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk || !walkCheckpointsData) return;
  // A coarse or stale fix (a network fix several hundred metres off) must not earn a coin: the same fix rule as checking in at a stop.
  if (!walkCheckpointFixUsable(state.rawUserLocation)) return;
  const fresh = tickWalkCheckpoints(walk.id, { lat: latitude, lon: longitude }, walkCheckpointsData);
  if (fresh.length) {
    if (typeof appHaptic === "function") appHaptic("checkpoint");
    showWalkRewardState({ walkId: walk.id, checkpointIds: fresh });
    renderWalkScreen({ inPlace: true });
  }
}

// Straight-line metres from the reader to a stop; null until there is a real location (the stand-in High Beach point is not "you").
// Measured from the fix the device delivered (state.rawUserLocation), the same one walkFixCurrentlyTrusted judges, not from the
// eased You marker: the control, the 10 s recheck and the tap on it all read one origin.
function walkStopDistance(walk, stopIndex) {
  const point = hasRealLocation() ? (state.rawUserLocation || state.userLocation) : null;
  const stop = walk.stops[stopIndex];
  if (!point || !stop) return null;
  const metres = distanceMetres(point.latitude, point.longitude, stop.lat, stop.lon);
  return Number.isFinite(metres) ? metres : null;
}

// Whether the latest real fix is accurate and recent enough to check in with (walkFixTrusted, js/walks.js): true, or the reason it is not.
function walkFixCurrentlyTrusted() {
  return walkFixIssue(state.rawUserLocation) || true;
}

// The check-in state last announced for the open stop; null until its panel has drawn (so opening a stop says nothing).
let walkAnnouncedZone = null;
let walkTrustTimer = null;
const WALK_TRUST_RECHECK_MS = 10_000;

// The distance chip under "Stop N of M" follows each fix too: added, replaced or removed, and none once the stop is reached.
function refreshWalkStopTravel(walk, stopIndex, metres) {
  const heading = els.inspectorBody && els.inspectorBody.querySelector(".walk-stop-heading");
  if (!heading) return;
  const template = document.createElement("template");
  template.innerHTML = walkProgressOf(walk).reached.includes(stopIndex) ? "" : walkStopTravelMarkup(metres, escapeHtml);
  const fresh = template.content.firstElementChild;
  const chip = heading.querySelector(".walk-travel");
  if (!fresh) chip?.remove();
  else if (!chip) heading.append(fresh);
  else if (chip.textContent !== fresh.textContent) chip.replaceWith(fresh);
}

// A new fix while a stop is open: the check-in control follows how close the reader is (I'm here only within range). The text is
// not a live region; #walkLive says only when the state changes (in range, out of range, waiting), never for a distance change.
function refreshWalkReachZone() {
  const screen = walkScreen();
  if (!screen || !Number.isInteger(screen.stopIndex) || screen.complete) return;
  const walk = loadedWalkById(screen.walkId);
  const zone = els.inspectorBody && els.inspectorBody.querySelector("[data-walk-here]");
  if (!walk) return;
  const metres = walkStopDistance(walk, screen.stopIndex);
  refreshWalkStopTravel(walk, screen.stopIndex, metres);
  if (!zone) return;
  const stop = walk.stops[screen.stopIndex];
  const trusted = walkFixCurrentlyTrusted();
  const key = `${screen.walkId}:${screen.stopIndex}`;
  const announced = walkAnnouncedZone && walkAnnouncedZone.key === key ? walkAnnouncedZone.state : null;
  const zoneState = walkReachZoneState(metres, trusted, announced === "here" || announced === "waiting");
  const template = document.createElement("template");
  template.innerHTML = walkReachZoneMarkup(stop, metres, escapeHtml, trusted, announced === "here" || announced === "waiting");
  const fresh = template.content.firstElementChild;
  if (fresh && (zone.dataset.walkZone !== fresh.dataset.walkZone || zone.textContent !== fresh.textContent)) {
    const hadFocus = zone.contains(document.activeElement);
    zone.replaceWith(fresh);
    if (hadFocus) {
      // The control under the reader's finger is gone: keep focus on the stop's heading, not the page.
      const title = els.inspectorBody.querySelector(".walk-stop-title");
      if (title) { title.setAttribute("tabindex", "-1"); title.focus({ preventScroll: true }); }
    }
  }
  if (announced !== null && announced !== zoneState) {
    const live = document.getElementById("walkLive");
    const line = walkReachZoneAnnouncement(zoneState, stop.name);
    if (live && line) live.textContent = line;
  }
  walkAnnouncedZone = { key, state: zoneState };
}

// While a stop is open a fix can go stale without any new fix arriving, so re-read how far the fix can be trusted every few seconds.
function scheduleWalkTrustCheck() {
  clearTimeout(walkTrustTimer);
  walkTrustTimer = null;
  const screen = walkScreen();
  if (!screen || !Number.isInteger(screen.stopIndex) || screen.complete) return;
  walkTrustTimer = setTimeout(() => { refreshWalkReachZone(); scheduleWalkTrustCheck(); }, WALK_TRUST_RECHECK_MS);
}

// The progress bars of the stage just rebuilt are replaced by the ones already on screen, brought up to date, so they never blink
// between stages: only the yellow marker moves, sliding across with a transform (the shared slow motion, none for reduced motion).
function keepWalkSegments(kept) {
  // A stop's progress row (back control, step arrows, bars) is kept whole: only the arrows' disabled state is brought up to date.
  const isRow = kept.classList.contains("walk-segments-row");
  const fresh = els.inspectorBody.querySelector(isRow ? ".walk-segments-row" : ".walk-segments");
  if (!fresh || fresh === kept) return;
  const keptStrip = isRow ? kept.querySelector(".walk-segments") : kept;
  const freshStrip = isRow ? fresh.querySelector(".walk-segments") : fresh;
  if (!keptStrip || !freshStrip) return;
  if (isRow) {
    const arrows = Array.from(kept.querySelectorAll(".walk-step-arrow"));
    const freshArrows = Array.from(fresh.querySelectorAll(".walk-step-arrow"));
    const keptEnd = kept.querySelector(".walk-end");
    const freshEnd = fresh.querySelector(".walk-end");
    if (arrows.length !== freshArrows.length || Boolean(keptEnd) !== Boolean(freshEnd) || (keptEnd && keptEnd.outerHTML !== freshEnd.outerHTML)) return;
    arrows.forEach((arrow, i) => { arrow.disabled = freshArrows[i].disabled; });
  }
  const keptBars = Array.from(keptStrip.querySelectorAll(".walk-segment"));
  const freshBars = Array.from(freshStrip.querySelectorAll(".walk-segment"));
  const keptMarker = keptStrip.querySelector(".walk-segments-marker");
  const freshMarker = freshStrip.querySelector(".walk-segments-marker");
  const sameKind = keptBars.length && keptBars.length === freshBars.length && keptMarker && freshMarker
    && keptBars[0].getAttributeNames().some((name) => name.startsWith("data-walk-") && freshBars[0].hasAttribute(name));
  if (!sameKind) return;
  const fromIndex = Number(keptMarker.dataset.index);
  // Only what differs is written: a bar that is not changing stage is not touched at all (no attribute churn across the whole row).
  const syncAttrs = (from, to, keep) => {
    const wanted = to.getAttributeNames().filter(keep);
    from.getAttributeNames().filter((name) => keep(name) && !to.hasAttribute(name)).forEach((name) => from.removeAttribute(name));
    wanted.forEach((name) => { if (from.getAttribute(name) !== to.getAttribute(name)) from.setAttribute(name, to.getAttribute(name)); });
  };
  keptBars.forEach((bar, i) => {
    const next = freshBars[i];
    if (bar.className !== next.className) bar.className = next.className;
    syncAttrs(bar, next, (name) => name.startsWith("data-walk-") || name.startsWith("aria-"));
  });
  const label = freshStrip.getAttribute("aria-label") || "";
  if (keptStrip.getAttribute("aria-label") !== label) keptStrip.setAttribute("aria-label", label);
  if (keptMarker.className !== freshMarker.className) keptMarker.className = freshMarker.className;
  if (keptMarker.dataset.index !== freshMarker.dataset.index) keptMarker.dataset.index = freshMarker.dataset.index;
  if (keptMarker.style.cssText !== freshMarker.style.cssText) keptMarker.style.cssText = freshMarker.style.cssText;
  fresh.replaceWith(kept);
  const toIndex = Number(keptMarker.dataset.index);
  if (fromIndex !== toIndex && !prefersReducedMotion()) {
    keptMarker.getAnimations().forEach((animation) => animation.cancel());
    const step = keptMarker.offsetWidth + 4;
    keptMarker.animate([{ transform: `translateX(${(fromIndex - toIndex) * step}px)` }, { transform: "translateX(0)" }], { duration: motionToken("--motion-slow", 280), easing: motionToken("--ease-in-out", "cubic-bezier(0.4, 0, 0.2, 1)") });
  }
}

function renderWalkScreen({ inPlace = false } = {}) {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk) return;
  // Moving between stages of the same walk keeps its header (the title, its icon and back control) as it is: only the outgoing
  // screen is captured for the slide. Rebuilding it each stage made the title flash at its overview size before the compact one.
  const sameWalkStage = walkChromeId === walk.id;
  if (sameWalkStage) captureScreenSnapshot();
  else {
    setInspectorSelectionChrome({ emoji: appIconHtml(walk.icon, "app-icon title-icon walk-title-icon"), showBack: true });
    walkChromeId = walk.id;
    syncTownCrumb(walksCrumbMarkup(escapeHtml));
  }
  els.inspectorTools.hidden = true;
  const kicker = walkKickerText(walk, walkTownName(walk));
  if (els.inspectorTitle.textContent !== walk.title) els.inspectorTitle.textContent = walk.title;
  if (els.inspectorType.textContent !== kicker) els.inspectorType.textContent = kicker;
  // The compact panel at a stop is its own small card under the walk header (css/inspector.css .is-walk-stop), which stays on every stage.
  // A checkpoint's panel is the same compact card.
  const checkpointOpen = walkHighlightedCheckpoint !== null && !Number.isInteger(screen.stopIndex) && checkpointsFor(walk.id, walkCheckpointsData || { checkpoints: [] }).some((item) => item.order === walkHighlightedCheckpoint);
  setWalkStopClass((Number.isInteger(screen.stopIndex) || checkpointOpen) && !screen.complete);
  const keptSegments = sameWalkStage ? els.inspectorBody.querySelector(".walk-segments-row, .walk-segments") : null;
  const heldFocus = inPlace ? walkFocusSelector(document.activeElement) : null;
  // An open Technical data stays open, reopened before the scroll position is restored so the height is there for it.
  const technicalOpen = inPlace && sameWalkStage && Boolean(els.inspectorBody.querySelector(".technical-details[open]"));
  const reopenTechnical = () => {
    const details = els.inspectorBody.querySelector(".technical-details");
    if (details) details.open = true;
  };
  transitionInspectorBody(walkScreenHtml(walk, screen), routeScreenDirection(), technicalOpen ? reopenTechnical : null, { preserveScroll: inPlace });
  if (keptSegments) keepWalkSegments(keptSegments);
  // A walk or one of its stages drawn afresh is a new moment to ask again after a refusal.
  syncScreenAwake({ retry: !inPlace });
  // Every change of progress redraws the walk screen, so this is where the Watch hears of it.
  publishWalkSnapshot(walk);
  walkAnnouncedZone = null;
  refreshWalkReachZone();
  scheduleWalkTrustCheck();
  settleWalkRecording(walk, screen);
  if (typeof walkLockSync === "function") walkLockSync();
  // Entering a walk returns the sheet to its 50% rest; stepping between its stages never touches the sheet, so a size the reader chose holds.
  if (!sameWalkStage) springInspectorBack();
  else if (els.inspector.classList.contains("minimized")) setInspectorMinimized(false, { reframe: false });
  // A redraw in place (a filter, a tick, late checkpoint data) leaves focus where the reader had it: the body's nodes are new,
  // so it goes to the same control among them.
  if (!inPlace) focusWalkScreen();
  else if (heldFocus) {
    const target = els.inspectorBody.querySelector(heldFocus);
    if (target) {
      if (!target.matches("button, a[href], input, summary, [tabindex]")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    }
  }
}

// A selector that finds the focused control again in a redrawn walk sheet: its data attributes and link address, else its
// first class, else (a <summary>) its <details>' class. Null when focus is not in the sheet's body.
function walkFocusSelector(element) {
  if (!element || !els.inspectorBody || element === els.inspectorBody || !els.inspectorBody.contains(element)) return null;
  const names = [...element.attributes].filter((attr) => attr.name.startsWith("data-") || attr.name === "href");
  if (names.length) return element.localName + names.map((attr) => `[${attr.name}="${CSS.escape(attr.value)}"]`).join("");
  if (element.classList.length) return `.${CSS.escape(element.classList[0])}`;
  const details = element.localName === "summary" ? element.parentElement : null;
  return details && details.classList.length ? `.${CSS.escape(details.classList[0])} > summary` : null;
}

// The screen's body is replaced on every action, which would drop focus to the page. Put it on the new screen's main action
// (I'm here, Next, Start, Next walk...), or its heading when it has none, so a keyboard or switch user carries on from there.
function focusWalkScreen() {
  const place = () => {
    // The watch below outlives a tap that leaves the walk (a Nearby card): never pull focus into the panel that opens.
    if (!walkScreen()) return;
    // At a stop out of range there is no primary button (I'm here waits for a fix), so use the stop's own heading.
    const target = (els.inspectorBody && els.inspectorBody.querySelector(".walk-btn-primary, .walk-stop-title")) || els.inspectorTitle;
    if (!target) return;
    if (!target.matches("button, a[href]")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  };
  place();
  // A fix or a list refresh can rebuild the screen in the same frame, dropping focus onto the page. If that happened, put it back.
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) place();
  });
  // A rebuild can also land a few frames later (a fix arriving after the stop changed), which the frame above misses. Watch the
  // sheet for a moment and put focus back whenever a rebuild has left it on the page (the same watch as report.js uses).
  const sheet = els.inspectorBody;
  if (sheet && typeof MutationObserver === "function") {
    const watch = new MutationObserver(() => {
      // Off the walk, the next screen looks after its own focus.
      if (!walkScreen()) { watch.disconnect(); return; }
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) place();
    });
    watch.observe(sheet, { childList: true, subtree: true });
    setTimeout(() => watch.disconnect(), 1000);
  }
}

// Back from a walk onto Nearby: focus the walk's own card (or the heading), not the page.
function focusAfterWalk(walkId) {
  const place = () => {
    const card = els.inspectorBody && els.inspectorBody.querySelector(`.walk-card[data-walk-id="${CSS.escape(walkId)}"]`);
    const target = card || els.inspectorTitle;
    if (!target || (document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected)) return;
    if (!target.matches("button, a[href]")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  };
  place();
  requestAnimationFrame(place);
}

// The camera: the whole route above the sheet, or the stop being looked at.
// The walk's frame: the whole route and every stop, fitted into the map the sheet and the top chrome leave (focusVisibleArea),
// whichever stop panel is open. The map is north-up while a walk is on screen and leans back with the phone, the fit solved for the
// lean the phone is held at (syncWalkLean keeps it so).
// deliberate:false (a resize of the window or sheet) keeps it a plain ease, without the journey's pull-back arc.
function frameWalk(walk, stopIndex, { animate = true, fit = true, deliberate = true, assumeInspectorOpen = true } = {}) {
  if (!walk) return;
  // Framing the walk is the reader's way back (or a new screen of the walk): the map is the walk's again.
  const screen = walkScreen();
  if (screen) screen.mapExplored = false;
  syncWalkBackButton();
  // Both fits are north-up ones: a map still turned by hand comes round, or the stop could be framed off screen.
  if (deliberate) easeHeldHeadingForFit();
  // fit:false when the stop's own route framing follows at once: one move to one final target, not a whole-walk zoom that is cut short.
  if (!fit) { walkLeanFitted = walkLeanKey(); return; }
  const points = walkRoutePoints(walk).concat(walk.stops.map((stop) => [stop.lon, stop.lat])).map(([lon, lat]) => projectLonLat(lon, lat));
  const fitWalk = () => {
    fitToPoints(points, false, { animate, focusVisibleArea: true, assumeInspectorOpen, deliberate, lean: cameraHeldOffReader() });
    walkLeanFitted = walkLeanKey();
  };
  if (cameraHeldOffReader() && !tiltFlatScreenActive()) atLandingTilt(fitWalk);
  else fitWalk();
}

// The lean the walk's fit was solved for. A change of the map's size or the sheet has its own refit.
let walkLeanFitted = "";
function walkLeanKey() {
  return tiltRotateXDeg().toFixed(1);
}

// Each frame: as the phone tips, the walk is fitted again to the lean drawn, so its route stays in view. Left alone once the
// reader has moved the map, while the camera is on its way, and while the pitch is still far behind the phone's.
function syncWalkLean() {
  if (!cameraHeldOffReader() || walkMapExplored() || state.viewportAnimationTo != null) return;
  if (Math.abs(tiltBetaTargetNow() - state.tiltBetaSmoothed) > TILT_LANDING_FIT_GAP_DEG) return;
  if (walkLeanKey() === walkLeanFitted) return;
  frameWalk(loadedWalkById(walkScreen().walkId), walkScreen().stopIndex, { animate: false, deliberate: false, assumeInspectorOpen: false });
}

// Whether the reader has moved the map on the open walk (dragged or zoomed it) since it was last framed on the route. While they have,
// nothing re-frames it (a GPS fix, a resize, the sheet settling): the map stays where they put it, and "Back to the walk" is the way
// back. A walk they are being navigated through (navTarget) is a selected place's map, whose own free pan and "Back to route" apply.
function walkMapExplored() {
  const screen = walkScreen();
  return Boolean(screen && screen.mapExplored && !screen.navTarget);
}

function markWalkMapExplored() {
  const screen = walkScreen();
  if (!screen || screen.navTarget || screen.mapExplored) return;
  screen.mapExplored = true;
  syncWalkBackButton();
}

// --- Arriving from a trail sign (/walks/<id>?from=sign) ----------------------------------------------------------------
// The welcome card shows once, on the walk itself, and goes for good when the reader closes it, leaves the walk or opens a
// stop. It waits (hidden) while another card holds the screen.
let signArrived = false;
// A card still waiting to show survives a reload (the "Update ready" restart): the address has already dropped from=sign.
const SIGN_WELCOME_PENDING_KEY = "ff-sign-welcome-pending";
let signWelcome = null; // { walkId, card, observer }

// True for a visit that came from a sign, with walks on: the 3D view is not offered to someone reading a sign (permission-asks.js).
function signArrivalActive() {
  return signArrived || (walksEnabled() && signArrivalWalkId(window.location.pathname, window.location.search) !== null);
}

function showSignWelcome(walk) {
  let pending = null;
  try { pending = sessionStorage.getItem(SIGN_WELCOME_PENDING_KEY); } catch {}
  if (!walksEnabled() || (pending !== walk.id && signArrivalWalkId(window.location.pathname, window.location.search) !== walk.id)) return;
  signArrived = true;
  // The address drops from=sign, so a reload or a shared copy of it is the plain walk.
  const params = new URLSearchParams(window.location.search);
  params.delete("from");
  const query = params.toString();
  writeHistoryEntry("replaceState", history.state, `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  dismissMotionPrompt();
  endSignWelcome();
  try { sessionStorage.setItem(SIGN_WELCOME_PENDING_KEY, walk.id); } catch {}
  const card = signWelcomeBannerEl(walk.start.name);
  card.querySelector("button").addEventListener("click", () => {
    endSignWelcome();
    els.inspectorBody?.querySelector("[data-walk-start], .walk-btn-primary")?.focus({ preventScroll: true });
  });
  // The words go in once the card is on screen (syncSignWelcome): a status that arrives already filled is not announced.
  const text = card.querySelector(".update-banner-text");
  let words = text.innerHTML;
  text.innerHTML = "";
  document.body.appendChild(card);
  const observer = new MutationObserver(syncSignWelcome);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "class"] });
  signWelcome = { walkId: walk.id, card, observer, say: () => {
    const now = words;
    words = "";
    if (now) requestAnimationFrame(() => { text.innerHTML = now; });
  } };
  requestAnimationFrame(syncSignWelcome);
}

function syncSignWelcome() {
  if (!signWelcome) return;
  const screen = walkScreen();
  const onWalk = screen && screen.walkId === signWelcome.walkId && !Number.isInteger(screen.stopIndex) && !screen.complete
    && !state.searchScreenOpen && walksEnabled();
  if (!onWalk) { endSignWelcome(); return; }
  const taken = [els.consentBanner, els.locationInviteBanner].some((banner) => banner && !banner.hidden)
    // The update banner counts even while it is sliding away: the restart that follows would take the card with it.
    || Boolean(document.querySelector("#updateBanner, #offlineSavedBanner, .onboarding-overlay:not([hidden])"));
  // Written only on a change: a class write is itself a mutation this observer would hear.
  if (signWelcome.card.classList.contains("is-visible") === taken) signWelcome.card.classList.toggle("is-visible", !taken);
  if (!taken) { signWelcome.say(); forgetPendingSignWelcome(); }
}

function forgetPendingSignWelcome() {
  try { sessionStorage.removeItem(SIGN_WELCOME_PENDING_KEY); } catch {}
}

function endSignWelcome() {
  if (!signWelcome) return;
  forgetPendingSignWelcome();
  const { card, observer } = signWelcome;
  signWelcome = null;
  observer.disconnect();
  card.remove();
}

function openWalk(walkId, { stopIndex = null, complete = false, checkpoint = null, source } = {}) {
  const walk = loadedWalkById(walkId);
  if (!walk) return false;
  clearWalkRewardState();
  // Opening a walk tells the Watch again even if nothing about it has changed.
  if (typeof Native !== "undefined" && Native.watch) Native.watch.opened();
  // Each walk opens with every category off on its page.
  walkPageFilterKeys = [];
  walkHighlightedCheckpoint = null;
  if (typeof trackGaScreenView === "function") trackGaScreenView("Walk");
  if (typeof trackWalkOpen === "function" && walkScreen()?.walkId !== walk.id) trackWalkOpen(walk.id, source);
  exitClusterExpansion();
  clearSelectionClusterRecord();
  const validStop = Number.isInteger(stopIndex) && stopIndex >= 0 && stopIndex < walk.stops.length ? stopIndex : null;
  // A tree checkpoint (#checkpoint-<order>) opens its panel; one the walk does not have is dropped once the checkpoints have loaded.
  const validCheckpoint = validStop === null && !complete && walkCheckpointOrderValid(walk, checkpoint) ? checkpoint : null;
  walkHighlightedCheckpoint = validCheckpoint;
  // The finish card is only for a finished walk: #complete on any other (an old history entry, a link) is the walk itself.
  const showComplete = Boolean(complete) && walkProgressOf(walk).status === "complete";
  state.selected = { type: "walk", item: null, walkId: walk.id, stopIndex: validStop, complete: showComplete, checkpoint: validCheckpoint };
  renderWalkScreen();
  updateCompassOverlay();
  if (validStop === null && !complete) showSignWelcome(walk);
  syncHashFromSelection();
  // Back/Forward or a link landing with a tree the walk does not have: the stale hash leaves the address bar.
  if (routeApplyDepth > 0 && ((Number.isInteger(checkpoint) && validCheckpoint === null) || (complete && !showComplete))) replaceUrlWithCurrentScreenRoute();
  updateDocumentTitle();
  // The map is flat on a walk: the pitch eases down to it (tiltAdvanceBeta), and the fit below is solved for the flat map it will stay.
  frameWalk(walk, validStop);
  startCompassSmoothing();
  requestDraw();
  return true;
}

// Moving inside the open walk (a stop, back to the walk, the complete card) keeps the walk's address and adds a fragment
// (#stop-<n>, #complete) with a history entry of its own, so Back and Forward step between the stops and a reload or shared link
// reopens the same one. Back/Forward arriving here (router applyRoute) writes nothing: the URL already says it.
function setWalkView({ stopIndex = null, complete = false, checkpoint = null }) {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk) return;
  const wasFramed = Number.isInteger(screen.stopIndex) || screen.complete;
  // A stop the walk does not have (a stale or hand-edited #stop-N) is the walk itself.
  screen.stopIndex = Number.isInteger(stopIndex) && stopIndex >= 0 && stopIndex < walk.stops.length ? stopIndex : null;
  screen.complete = Boolean(complete) && walkProgressOf(walk).status === "complete";
  // A tree checkpoint is one more view of the walk (#checkpoint-<order>); a stop or the finish card replaces it.
  screen.checkpoint = screen.stopIndex === null && !screen.complete && walkCheckpointOrderValid(walk, checkpoint) ? checkpoint : null;
  walkHighlightedCheckpoint = screen.checkpoint;
  // "Navigate to <stop>" belongs to the view it was asked on: any move inside the walk lets it go, so the walk is the map's again
  // (framed, held through fixes, with "Back to the walk" once the map is moved).
  delete screen.navTarget;
  // Nor do what was said about recording there, or a "Saved to Apple Health", follow the reader.
  delete screen.recordMessage;
  delete screen.recordSaved;
  delete screen.finishFailed;
  // A tree opening or closing (the walk and a tree panel, no stop or finish card either side) keeps a just-reached banner, as it always did.
  if (wasFramed || Number.isInteger(screen.stopIndex) || screen.complete) clearWalkBanner();
  renderWalkScreen();
  syncHashFromSelection();
  if (routeApplyDepth > 0) replaceUrlWithCurrentScreenRoute();
  // On a stop that is not reached yet the map navigates there by itself: the route from the reader to the stop, drawn and framed,
  // following them to the next stop. (Without a real location there is nothing to draw; "Use my location to check in" asks.)
  const navigates = Number.isInteger(screen.stopIndex) && !screen.complete && !walkProgressOf(walk).reached.includes(screen.stopIndex) && hasRealLocation();
  // Start the routing graph now: the framing is the straight-line guess until it is ready, so the sooner it is, the sooner the exact route is used.
  if (hasRealLocation()) ensureRoutingGraph();
  // Opening or closing a tree panel leaves the map where the reader has it; any other move reframes the walk.
  if (screen.checkpoint === null || wasFramed) frameWalk(walk, screen.stopIndex, { fit: !navigates });
  if (navigates) walkNavigateToStop();
  // A finished walk has nowhere to guide to, so the last stop's direction arrow goes with it.
  else if (screen.complete) updateCompassOverlay();
  // Leaving a stop redraws no arrow, so the Watch is told here that it is no longer the destination.
  if (!navigates && typeof watchDestinationSync === "function") watchDestinationSync();
  requestDraw();
}

let walkBannerTimer = null;
function clearWalkBanner() {
  clearTimeout(walkBannerTimer);
  walkBannerTimer = null;
  document.querySelectorAll(".walk-banner").forEach((node) => node.remove());
  const live = document.getElementById("walkLive");
  if (live) live.textContent = "";
}

// A stop checked in: the page's one live region says so ("Stop reached +10 coins"), and confetti bursts from the tap.
function showWalkBanner(walk) {
  clearWalkBanner();
  const banner = walkReachedBannerText(walk);
  const live = document.getElementById("walkLive");
  if (live) live.textContent = `${banner.text}${banner.coins ? ` ${banner.coins}` : ""}`;
  walkConfettiBurst(lastPointerPoint);
}

function walkReachCurrentStop() {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk || !Number.isInteger(screen.stopIndex)) return;
  // The control may be a moment old: check in only if the reader is still in range on a fix that can be trusted. The same
  // rule as the control (range with its leave margin, one origin), so a tap on "I'm here" does what the control promised.
  const metres = walkStopDistance(walk, screen.stopIndex);
  const shown = walkAnnouncedZone && walkAnnouncedZone.key === `${screen.walkId}:${screen.stopIndex}` ? walkAnnouncedZone.state : null;
  if (!(walkStopInRange(metres, shown === "here" || shown === "waiting") && walkFixCurrentlyTrusted() === true)) {
    refreshWalkReachZone();
    return;
  }
  const result = walkRecordStop(walk, screen.stopIndex);
  if (result.failed) {
    // The browser refused the write: the stop (or the finish) would not stay, so say so rather than celebrate it.
    const live = document.getElementById("walkLive");
    if (live) live.textContent = `Could not save your progress on this device, so this ${result.failed === "stop" ? "stop was not marked as reached" : "walk was not marked as complete"}.`;
    return;
  }
  showWalkRewardState({ walkId: walk.id, stopIndex: screen.stopIndex });
  setWalkView({ stopIndex: result.finished ? null : screen.stopIndex, complete: result.finished });
  showWalkBanner(walk);
}

// The one check-in, from "I'm here", the Watch or the lock screen (js/walk-lockscreen.js): stores the stop, completes the walk on its last one, and records the walk
// events. Returns { finished } (this stop completed the walk) or { failed: "stop" | "walk" } when the write was refused.
function walkRecordStop(walk, stopIndex) {
  const before = walkProgressOf(walk);
  const wasComplete = before.status === "complete";
  let progress = markStopReached(walk.id, stopIndex, walk.stops.length);
  if (!progress.saved) return { failed: "stop" };
  // First-party walk events (js/tracker.js; spec "Walk events"): only for a stop newly reached on this attempt.
  if (typeof trackWalkEvent === "function" && !before.reached.includes(stopIndex)) {
    if (!before.reached.length) trackWalkEvent("start", walk.id, stopIndex, walk.stops.length);
    trackWalkEvent("stage", walk.id, stopIndex, walk.stops.length);
  }
  if (progress.count >= walk.stops.length && !progress.completedAt) {
    progress = markWalkComplete(walk.id, walk.stops.length);
    if (!progress.saved) return { failed: "walk" };
    if (typeof trackWalkEvent === "function") trackWalkEvent("complete", walk.id, walk.stops.length - 1, walk.stops.length);
  }
  if (typeof appHaptic === "function") appHaptic("checkin");
  return { finished: progress.status === "complete" && !wasComplete };
}

// --- The watch (spec/spec-native.md "Apple Watch", "Wear OS"; Native.watch is null everywhere but the phone apps) -------------

function walkLiveSnapshot(walk) {
  const coins = { earned: walkCheckpointCoinsNow(walk), total: walkCheckpointCoinTotalFor(walk), brought: walkCheckpointBroughtCoins(walk) };
  return walkSnapshotOf(walk, walkProgressOf(walk), {
    journey: walkJourneyFor(walk),
    checkpoints: walkCheckpointsData ? checkpointsFor(walk.id, walkCheckpointsData) : [],
    reachedIds: readWalkCheckpoints()[walk.id] || [],
    coins,
  });
}

function publishWalkSnapshot(walk, options) {
  // A trail walk's one stop is its start, which the Watch would check in by itself and so finish the walk unwalked.
  if (typeof Native !== "undefined" && Native.watch && !walk.routeKind) Native.watch.send(walkLiveSnapshot(walk), options);
}

// When each walk was last started again: a Watch check-in made before that is out of date.
const WATCH_RESETS_KEY = "ff-watch-resets-v1";

function readWatchResets() {
  try {
    const resets = JSON.parse(localStorage.getItem(WATCH_RESETS_KEY) || "{}");
    return resets && typeof resets === "object" ? resets : {};
  } catch {
    return {};
  }
}

function isBeforeReset(entry, resets) {
  const resetAt = resets[entry.walkId];
  return Number.isFinite(resetAt) && !(entry.checkedAt > resetAt);
}

// "Start again": the Watch is told it is a fresh start, and nothing it checked in before now counts.
function resetWatchCheckIns(walkId) {
  if (typeof Native === "undefined" || !Native.watch) return;
  try {
    localStorage.setItem(WATCH_RESETS_KEY, JSON.stringify({ ...readWatchResets(), [walkId]: Date.now() }));
  } catch {}
  watchCheckInsWaiting = (watchCheckInsWaiting || readWatchCheckIns()).filter((entry) => entry.walkId !== walkId);
  writeWatchCheckIns(watchCheckInsWaiting);
  Native.watch.opened();
}

// Check-ins from the Watch wait here (and in storage, across a relaunch) until their walk has loaded.
const WATCH_CHECK_INS_KEY = "ff-watch-checkins-v1";
const WATCH_CHECK_INS_MAX = 50;

function readWatchCheckIns() {
  try {
    const list = JSON.parse(localStorage.getItem(WATCH_CHECK_INS_KEY) || "[]");
    return Array.isArray(list) ? list.filter(isWatchCheckIn) : [];
  } catch {
    return [];
  }
}

function writeWatchCheckIns(list) {
  try {
    if (list.length) localStorage.setItem(WATCH_CHECK_INS_KEY, JSON.stringify(list));
    else localStorage.removeItem(WATCH_CHECK_INS_KEY);
    return true;
  } catch {
    return false;
  }
}

function isWatchCheckIn(entry) {
  return Boolean(entry) && typeof entry.walkId === "string" && entry.walkId !== "" && Number.isInteger(entry.stopIndex) && entry.stopIndex >= 0;
}

let watchCheckInsWaiting = null;

function receiveWatchCheckIn(event) {
  if (!isWatchCheckIn(event)) return;
  const entry = { walkId: event.walkId, stopIndex: event.stopIndex, checkedAt: event.checkedAt };
  if (isBeforeReset(entry, readWatchResets())) {
    Native.watch.ack(entry);
    return;
  }
  if (!watchCheckInsWaiting) watchCheckInsWaiting = readWatchCheckIns();
  watchCheckInsWaiting = watchCheckInsWaiting
    .filter((other) => other.walkId !== entry.walkId || other.stopIndex !== entry.stopIndex)
    .concat(entry).slice(-WATCH_CHECK_INS_MAX);
  // Once stored here the shell can let it go; if storage refuses, the shell hands it over again at the next launch.
  if (writeWatchCheckIns(watchCheckInsWaiting)) Native.watch.ack(entry);
  applyWatchCheckIns();
}

// Also called when the walks arrive (js/loader.js): applies whatever is waiting for them.
function applyWatchCheckIns() {
  if (typeof Native === "undefined" || !Native.watch) return;
  if (!watchCheckInsWaiting) watchCheckInsWaiting = readWatchCheckIns();
  if (!watchCheckInsWaiting.length) return;
  watchCheckInsWaiting = watchCheckInsWaiting.filter(({ walkId, stopIndex }) => {
    const walk = loadedWalkById(walkId);
    if (!walk) return true;
    return stopIndex < walk.stops.length && !applyWatchCheckIn(walk, stopIndex);
  });
  writeWatchCheckIns(watchCheckInsWaiting);
}

// True once dealt with (recorded, or already reached); false when storage refused it, to try again later.
function applyWatchCheckIn(walk, stopIndex) {
  const before = walkProgressOf(walk);
  if (before.reached.includes(stopIndex) && (before.completedAt || before.count < walk.stops.length)) return true;
  const result = walkRecordStop(walk, stopIndex);
  if (result.failed) return false;
  const screen = walkScreen();
  if (screen && screen.walkId === walk.id) {
    showWalkRewardState({ walkId: walk.id, stopIndex });
    // On that stop (or finishing the walk) the screen answers as it does to "I'm here"; any other view stays where it is.
    if (result.finished || screen.stopIndex === stopIndex) {
      setWalkView({ stopIndex: result.finished ? null : stopIndex, complete: result.finished });
      showWalkBanner(walk);
    } else renderWalkScreen({ inPlace: true });
  } else if (document.querySelector(".walk-card")) refreshAfterLateData();
  else if (typeof communityScreenOpen === "function" && communityScreenOpen() && typeof communityRenderContributions === "function") communityRenderContributions();
  if (result.finished && typeof finishCompletedWalkRecording === "function") finishCompletedWalkRecording(walk);
  requestDraw();
  // The Watch hears back, unless the phone has since moved it on to another walk.
  if (!Native.watch.walkId || Native.watch.walkId === walk.id) publishWalkSnapshot(walk);
  return true;
}

// Registered by js/app.js. The bridge keeps a check-in made while the app was closed until this listens.
function wireWatchCheckIns() {
  if (typeof Native === "undefined" || !Native.watch) return;
  Native.watch.onCheckIn(receiveWatchCheckIn);
  applyWatchCheckIns();
}

function walkNextStop({ startDirections = false } = {}) {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk) return;
  const next = walkNextStopIndex(walk, walkProgressOf(walk), Number.isInteger(screen.stopIndex) ? screen.stopIndex : -1);
  if (next != null && startDirections) { walkSelectStop(next, { askLocation: true }); return; }
  setWalkView(next == null ? { complete: walkProgressOf(walk).status === "complete" } : { stopIndex: next });
}

// "Start again" clears the walk's ticked stops and trees (coins already earned are kept), so it asks first: the button becomes the question, with the
// safe answer named and focused.
function walkAskRestart(button) {
  const actions = button.closest(".walk-actions");
  if (!actions || actions.querySelector("[data-walk-restart-confirm]")) return;
  button.hidden = true;
  const ask = document.createElement("div");
  ask.className = "walk-confirm";
  // A small inline confirm: an alert dialog (announced when it appears), named and described, Escape cancels it.
  ask.setAttribute("role", "alertdialog");
  ask.setAttribute("aria-label", "Start this walk again?");
  ask.setAttribute("aria-describedby", "walkConfirmText");
  ask.innerHTML = `<p class="walk-confirm-text" id="walkConfirmText">Start again? This clears the stops and trees you have ticked on this walk. Coins you have earned stay yours.</p>` +
    `<button class="button walk-btn walk-btn-primary" type="button" data-walk-restart-cancel>Keep my progress</button>` +
    `<button class="button button-ghost walk-btn" type="button" data-walk-restart-confirm>Yes, start again</button>`;
  actions.appendChild(ask);
  ask.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    ask.remove();
    button.hidden = false;
    button.focus();
  });
  ask.querySelector("[data-walk-restart-cancel]").focus({ preventScroll: false });
}

function walkRestart() {
  const screen = walkScreen();
  if (!screen) return;
  resetWalk(screen.walkId);
  resetWalkCheckpoints(screen.walkId);
  resetWatchCheckIns(screen.walkId);
  if (typeof walkLockRestart === "function") walkLockRestart(screen.walkId);
  setWalkView({});
}

// Opens a stop of the open walk: its panel, its pin on the map made bigger and pulsing, and (with a real location) the route to
// it, kept on screen until another stop or the walk is chosen. It never opens the place that happens to stand near the stop.
function walkSelectStop(index, { askLocation = false } = {}) {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk || !Number.isInteger(index) || index < 0 || index >= walk.stops.length) return;
  setWalkView({ stopIndex: index });
  // Asking for the location is the reader's own choice ("Start the walk"); with one already, setWalkView has navigated.
  if (askLocation && !hasRealLocation()) walkNavigateToStop();
}

// Navigates to the open stop: draws the walking route from the reader to the stop on the map and frames it, in the app (the same route a
// selected place gets). With no real location it asks for it, as "Use my location to check in" does.
function walkStopNavTarget(stop) {
  return { type: "walkstop", name: stop.name, latitude: stop.lat, longitude: stop.lon, point: projectLonLat(stop.lon, stop.lat) };
}

function walkNavigateToStop() {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk || !Number.isInteger(screen.stopIndex)) return;
  if (!hasRealLocation()) {
    if (locationRequestRefusal === "denied") explainRefusedLocationRequest({ denied: true });
    else { rememberLocationChoice("granted"); locateUser({ initial: false, preserveSelection: true }); }
    return;
  }
  const stop = walk.stops[screen.stopIndex];
  state.selected.navTarget = walkStopNavTarget(stop);
  updateCompassOverlay();
  // With a compass the map turns to the phone: one move to that framing, as picking a place makes.
  if (selectedNavigationHeadingUpActive()) {
    // Framing the stop takes the camera back from a pan, as the flat fit (force) does.
    endFreePan();
    clearManualCameraOverride();
    animateToHeadingUpNavigationViewport(HEADING_UP_NAV_ANIMATION_MS, { assumeInspectorOpen: true, deliberate: true });
  } else {
    ensureUserAndSelectionVisible({ force: true, animate: !prefersReducedMotion(), assumeInspectorOpen: true });
  }
  requestDraw();
}

// The categories the reader has turned on for the walk on screen. Kept apart from the overview filters, and all off by default.
let walkPageFilterKeys = [];
// The checkpoint the reader tapped: its marker on the map is drawn larger, like the stop being looked at.
let walkHighlightedCheckpoint = null;
// A checkpoint order the walk can open: any whole number until the checkpoints have loaded (a reloaded #checkpoint-<n> waits for them),
// then only one the walk has.
function walkCheckpointOrderValid(walk, order) {
  if (!Number.isInteger(order)) return false;
  return !walkCheckpointsData || checkpointsFor(walk.id, walkCheckpointsData).some((item) => item.order === order);
}
// Opening or leaving a tree's panel writes its own history entry, like a stop (setWalkView).
function highlightWalkCheckpoint(order) {
  setWalkView({ checkpoint: order });
}
// Opens a tree's panel from anywhere in the walk (its row, a progress bar, a step arrow), leaving an open stop if there is one.
function walkOpenCheckpoint(order) {
  highlightWalkCheckpoint(order);
}
// The previous (-1) or next (+1) item of the journey from the stop or tree open, in the one numbered list.
function walkStepJourney(direction) {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk) return;
  const journey = walkJourneyFor(walk);
  // A trail walk steps between its checkpoints.
  if (!journey && !Number.isInteger(screen.stopIndex)) {
    const list = checkpointsFor(walk.id, walkCheckpointsData || { checkpoints: [] });
    const target = list[list.findIndex((item) => item.order === walkHighlightedCheckpoint) + direction];
    if (target) walkOpenCheckpoint(target.order);
    return;
  }
  if (!journey) { walkSelectStop(screen.stopIndex + direction); return; }
  const here = journey.findIndex((item) => (Number.isInteger(screen.stopIndex) ? item.kind === "stop" && item.stopIndex === screen.stopIndex : item.kind === "checkpoint" && item.cp.order === walkHighlightedCheckpoint));
  const target = journey[here + direction];
  if (here < 0 || !target) return;
  if (target.kind === "stop") walkSelectStop(target.stopIndex);
  else walkOpenCheckpoint(target.cp.order);
}

// The walk page reuses the Nearby category rail. Its pick is the walk's own, kept apart from the overview filters, and empty
// (nothing shown) until the reader turns something on.
function toggleWalkPageFilter(key) {
  if (!key) return;
  walkPageFilterKeys = walkPageFilterKeys.includes(key) ? walkPageFilterKeys.filter((k) => k !== key) : walkPageFilterKeys.concat(key);
  // A filter only changes what the map shows: the panel stays put (no slide).
  renderWalkScreen({ inPlace: true });
  requestDraw();
}

// The clicks inside the walk screen (the inspector body's own listener in js/nav.js hands them here).
function handleWalkScreenClick(event) {
  const target = event.target;
  if (handleWalkRecordingClick(target)) return true;
  const open = (selector) => target.closest(selector);
  const stepArrow = open("[data-walk-step]");
  // The body is rebuilt on a step, so put focus back on the same kind of control (the arrow just pressed, the segment picked).
  const refocus = (selector) => { const again = els.inspectorBody && els.inspectorBody.querySelector(`${selector}:not([disabled])`); if (again) again.focus({ preventScroll: true }); };
  if (stepArrow) { if (!stepArrow.disabled) { walkStepJourney(Number(stepArrow.dataset.walkStep)); refocus(`[data-walk-step="${stepArrow.dataset.walkStep}"]`); } return true; }
  const stop = open("[data-walk-stop], [data-walk-segment]");
  if (stop) { const index = Number(stop.dataset.walkStop ?? stop.dataset.walkSegment); walkSelectStop(index); if (stop.dataset.walkSegment !== undefined) refocus(`[data-walk-segment="${index}"]`); return true; }
  if (open("[data-walk-checkpoint-back]")) { highlightWalkCheckpoint(null); return true; }
  const checkpoint = open("[data-walk-checkpoint]");
  if (checkpoint) { walkOpenCheckpoint(Number(checkpoint.dataset.walkCheckpoint)); return true; }
  if (open("[data-walk-start]")) { walkLockStartWalk(() => { walkNextStop({ startDirections: true }); if (typeof nav3dStart === "function") nav3dStart(); }); return true; }
  if (open("[data-walk-lock-toggle]")) { walkLockToggle(); return true; }
  if (open("[data-walk-next]")) { walkNextStop(); return true; }
  if (open("[data-walk-reach]")) { walkReachCurrentStop(); return true; }
  if (open("[data-walk-share-location]")) {
    // The same ask as "Use my location" (the system prompt); a refusal already given is explained rather than asked again.
    if (locationRequestRefusal === "denied") explainRefusedLocationRequest({ denied: true });
    else { rememberLocationChoice("granted"); locateUser({ initial: false, preserveSelection: true }); }
    return true;
  }
  if (open("[data-walk-end]")) { setWalkView({}); return true; }
  if (open("[data-walk-finish]")) { setWalkView({ complete: true }); return true; }
  if (open("[data-walk-restart]")) { walkAskRestart(open("[data-walk-restart]")); return true; }
  if (open("[data-walk-restart-confirm]")) { walkRestart(); return true; }
  if (open("[data-walk-restart-cancel]")) { setWalkView({}); return true; }
  if (open("[data-walk-share]")) { openWalkShare(open("[data-walk-share]")); return true; }
  const next = open("[data-walk-open-next]");
  if (next) { openWalk(next.dataset.walkOpenNext); return true; }
  if (open("[data-walk-all]")) { openWalksPage(); return true; }
  return false;
}
