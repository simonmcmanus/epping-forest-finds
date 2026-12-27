// The town sheet's context and header markup, and the town picker (the towns map). Loaded before js/app.js, which
// calls wireTownPickerEvents() as part of its own wiring.

// The town sheet's context ({ town, def: null }): a town named by /places/<slug>/ or /walks/, or chosen on the map, no category on screen.
function townSheetContext() {
  const context = townCategoryContext();
  if (!context) return null;
  if (!context.def) return context;
  // A category path whose chips the reader has changed is the town sheet from then on.
  const scope = townCategoryScope();
  return scope && scope.def.synthetic ? context : null;
}

// The town sheet's header: the town's icon and name start choosing another town; nothing sits under the name.
// With no town on the sheet the Nearby header is unchanged.
function townSheetIconHtml(context) {
  const enter = townEntranceAttrs("sign", context.town.slug, "");
  const swing = enter.cls && typeof claimTownCrestSwing === "function" && claimTownCrestSwing(context.town.slug) ? " town-crest-swing" : "";
  return `<span class="town-sheet-icon${enter.cls ? ` ${enter.cls}${swing}` : ""}"${enter.attr} data-town-picker-open aria-hidden="true">${appIconHtml(townButtonIconName(context.town.signpost) || context.town.icon || "nearby", "app-icon title-icon")}</span>`;
}
function townSheetLineHtml(context) {
  return townSheetLineMarkup(context.town, escapeHtml);
}
function townSheetTitleHtml(context) {
  // The Nearby tab's heading is "Places in <town>" to a screen reader, as its served page says it.
  const before = townPageTab() === "nearby" ? '<span class="sr-only">Places in </span>' : "";
  return `${before}<button class="town-sheet-name" type="button" data-town-picker-open>${escapeHtml(context.town.name)}</button>`;
}

// --- Choosing a town (a map view with a slim bar, not a dialog) -----------------------------------------------------
// While state.townChoosing is on the camera frames every town, each town's area is drawn and named, and a tap inside one
// chooses it. The bar is a small Cancel (none on /places/); the towns are chosen by a tap on the map or a button in the places list. Escape, Cancel
// and the device Back leave it, and focus returns to what opened it. Choosing sets the town (state.townSlug, Everything,
// /places/<slug>/) and frames it.
const townPickerState = { overlay: null, opener: null, token: null };

// `restoreToken` reopens the picker for a history entry that already carries it (Forward onto it), without pushing another.
// The direct /places/ load's towns frame plays its reveal once per page load (see townsPageLoadReveal).
let townsPageRevealPlayed = false;

// The first /places/ open after its towns arrive. Before the towns come in the forest is drawn at a tiny scale (the
// dot); animating from there to the towns frame zoomed in almost five times in one sweep. Instead the camera starts
// at a slightly zoomed-out copy of the final towns frame, eases to it, and the canvas fades up in the same beat.
// Reduced motion keeps the plain snap (the caller falls back to ensureOverviewTargetsVisible).
function townsPageLoadReveal() {
  townsPageRevealPlayed = true;
  const canvas = els.canvas;
  // The final frame, computed exactly as the towns map frames it on a plain open.
  ensureOverviewTargetsVisible({ animate: false });
  const final = { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty };
  if (!(final.scale > 0) || !canvas) return;
  const k = TOWNS_LOAD_REVEAL_START_SCALE;
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  state.viewport.scale = final.scale * k;
  state.viewport.tx = cx - (cx - final.tx) * k;
  state.viewport.ty = cy - (cy - final.ty) * k;
  // Eases from that start to the same final fit: a small zoom ratio, so the ordinary cubic ease applies (no arc).
  ensureOverviewTargetsVisible({ animate: true, durationMs: TOWNS_LOAD_REVEAL_MS });
  const stage = els.mapStage;
  if (stage) {
    stage.classList.add("towns-load-in");
    stage.addEventListener("animationend", () => stage.classList.remove("towns-load-in"), { once: true });
  }
}

function openTownPicker(opener, { restoreToken = null } = {}) {
  const towns = loadedTowns();
  if (!towns || townPickerState.overlay) return;
  // An opened group, and its spread pins, belong to the screen being left.
  if (typeof exitClusterExpansion === "function") exitClusterExpansion();
  // Remember whether the sheet was minimised so closing the picker restores it.
  townPickerState.sheetWasMinimized = els.inspector.classList.contains("minimized");
  // Where the 3D map will fill a phone's screen the sheet is at its peek, or as the reader last had it here (js/places-map.js). Everywhere else
  // the sheet stays open: it is the Epping Forest panel here (forestPanelHtml), at the one shared sheet height (50%, or the height the reader dragged it to; css/map-ui.css), so the towns frame is fitted against that footprint.
  if (typeof placesMapOpenSheet === "function") placesMapOpenSheet();
  // From a town in 3D the move back to the forest starts while the 2D map still shows the town, and ends clear of that sheet.
  if (typeof placesMapLeave === "function") placesMapLeave();
  if (typeof trackGaScreenView === "function") trackGaScreenView("Places");
  const overlay = document.createElement("div");
  overlay.className = "town-picker town-choose-bar";
  overlay.setAttribute("role", "region");
  overlay.setAttribute("aria-label", "Choose a place");
  const current = state.townSlug && loadedTownBySlug(state.townSlug) ? state.townSlug : null;
  // The bar is an empty, hidden region (the map is chosen from by tapping a town; the places list is the other way). There is no Cancel:
  // the tab strip is the way out, and Escape and the device Back still leave it.
  overlay.hidden = true;
  document.body.appendChild(overlay);
  townPickerState.overlay = overlay;
  townPickerState.opener = opener || document.activeElement;
  townPickerState.token = restoreToken || `tp${Date.now()}`;
  state.townChoosing = true;
  state.townsCameraMoved = false;
  // The first-run consent card and the location invite step aside while the map is being chosen from (CSS), and come back after.
  document.body.classList.add("town-choosing");
  if (typeof selectOverview === "function" && isOverviewScreenActive()) selectOverview();
  // Only the first open of a page load can reveal: any other open (a link, or Back/Forward onto /places/) is an ordinary arrival.
  if (restoreToken !== "towns-page") townsPageRevealPlayed = true;
  // The reveal is for the direct load only. Back from a town, or Forward onto /places/, arrives mid-session from a town's own
  // view: the reveal would cut the camera to its start scale in one frame, so those take the ordinary animated refit below.
  if (restoreToken === "towns-page" && routerBooting && !townsPageRevealPlayed && state.dataLoaded && !prefersReducedMotion()) townsPageLoadReveal();
  else ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS, deliberate: true });
  requestDraw();
  // The address is /places/; the link that opened the picker may already have pushed it (navigateInApp), so mark that entry rather than stack a second.
  if (!restoreToken) writeHistoryEntry(onTownsPage() ? "replaceState" : "pushState", { ...(history.state || {}), townPicker: townPickerState.token }, "/places/");
  // Focus is not inside the bar, so Escape is heard on the document while choosing.
  // Over an open bus, stop or train panel the press is that one's (js/transit.js), whichever of the two hears it first.
  townPickerState.onEscape = (event) => {
    if (event.key === "Escape" && !event.defaultPrevented && !window.Transit?.isOpen() && townPickerState.overlay === overlay) { event.preventDefault(); closeTownPicker({ viaHistory: true }); }
  };
  document.addEventListener("keydown", townPickerState.onEscape);
}

// /places/ (the generated towns page) opens as the towns map: the choosing view, with no history entry of its own to retrace.
function onTownsPage() {
  return window.location.pathname.replace(/\/+$/, "") === "/places";
}
function townsPageMapShowing() {
  return onTownsPage() && Boolean(townPickerState.overlay);
}
// The address decides whether the towns map is open (back/forward and links apply routes through here).
function syncTownsPageWithAddress() {
  if (onTownsPage()) openTownsPageMap();
  else if (townPickerState.overlay) dismissTownPicker({ refit: false, render: false, keepUrl: true });
}
function openTownsPageMap() {
  if (onTownsPage() && !townPickerState.overlay) openTownPicker(null, { restoreToken: "towns-page" });
}

// Removes the sheet and returns focus to the opener (or, if a re-render replaced it, to the town sheet's own opener).
function dismissTownPicker({ refit = true, render = true, keepUrl = false, toTown = /^\/places\/[^/]/.test(window.location.pathname) } = {}) {
  const { overlay, opener } = townPickerState;
  if (!overlay) return;
  overlay.remove();
  restorePageBehind(overlay);
  if (townPickerState.onEscape) document.removeEventListener("keydown", townPickerState.onEscape);
  townPickerState.onEscape = null;
  if (state.townChoosing) {
    state.townChoosing = false;
    state.townsCameraMoved = false;
    setTownHover(null);
    document.body.classList.remove("town-choosing");
    if (typeof placesMapHoldsSheet === "function" && placesMapHoldsSheet()) placesMapCloseSheet({ toTown });
    else if (isBottomSheetLayout() && !townPickerState.sheetWasMinimized) setInspectorMinimized(false, { reframe: false });
    // The sheet was the Epping Forest panel while choosing: show the town (or Nearby) it was before.
    if (render && typeof selectOverview === "function" && isOverviewScreenActive()) selectOverview();
    if (refit) ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS });
    requestDraw();
  }
  townPickerState.overlay = null;
  // Leaving the towns page's map without a choice is plain Nearby, at its own address.
  if (onTownsPage() && !keepUrl) writeHistoryEntry("replaceState", { ...(history.state || {}), townPicker: undefined }, `${NEARBY_PATH}${window.location.search}`);
  townPickerState.token = null;
  const target = opener && opener.isConnected ? opener : document.querySelector(".town-sheet-name") || document.querySelector("[data-town-picker-open]");
  townPickerState.opener = null;
  if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
}

// Close by the sheet's own controls goes back one history entry (the one open pushed), so the popstate handler dismisses it.
// Any marked entry is one the picker pushed: reached by Back, the router may have reopened the map under another token first.
function closeTownPicker({ viaHistory = false } = {}) {
  if (!townPickerState.overlay) return;
  if (viaHistory && history.state && history.state.townPicker) history.back();
  else dismissTownPicker();
}

// The header's icon and name sit outside the inspector body the list's click handler (js/nav.js) listens on.
function wireTownPickerEvents() {
  document.addEventListener("click", (event) => {
    if (event.target.closest && event.target.closest("[data-towns-retry]") && typeof retryTownsNow === "function") { retryTownsNow(); return; }
    if (event.target.closest && event.target.closest("[data-walks-retry]") && typeof retryWalksNow === "function") { retryWalksNow(); return; }
    const treesRetry = event.target.closest && event.target.closest("[data-town-trees-retry]");
    if (treesRetry) {
      // The retry rewrites the list and takes the button with it: a keyboard reader is left on the panel's heading, not the page.
      if (document.activeElement === treesRetry && els.inspectorTitle) {
        els.inspectorTitle.tabIndex = -1;
        els.inspectorTitle.focus({ preventScroll: true });
      }
      retryTownTrees();
      return;
    }
    // The forest-wide Nearby tab goes to Nearby (it leaves the places page and any town), never a plain link.
    const forestNearby = event.target.closest && event.target.closest("[data-forest-nearby]");
    if (forestNearby && els.nearbyToggle && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      // The places view is open (the Nearby button would only refit it): Nearby is its own address, a new history entry the route
      // applies (so Back returns to /places/ and the panel and map follow the address either way).
      if (state.townChoosing) { navigateInApp(NEARBY_PATH); return; }
      // With the 3D map the Explore button leads to the forest, so this goes to Nearby itself.
      if (typeof placesMapExplores === "function" && placesMapExplores()) goToNearby();
      else els.nearbyToggle.click();
      return;
    }
    const allWalks = event.target.closest && event.target.closest("[data-all-walks]");
    if (allWalks && !event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); openWalksPage(); return; }
    const explore = event.target.closest && event.target.closest("[data-explore-forest]");
    const forestTown = event.target.closest && event.target.closest("[data-forest-town]");
    if (forestTown && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) { event.preventDefault(); chooseTown(forestTown.dataset.forestTown); return; }
    if (explore && loadedTowns() && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); openTownPicker(explore); return; }
    // Towns not loaded yet (slow or failed): still an in-app navigation, never the browser following the href and reloading the
    // document. The router draws /places/ in its loading or retry state, as a deep link to it does.
    if (explore && explore.tagName === "A" && explore.target !== "_blank" && explore.getAttribute("href") && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); navigateInApp(explore.getAttribute("href")); return; }
    // The prerendered town name is a plain span until the Nearby list's first render swaps in the button; it opens the map choice all the same.
    const opener = event.target.closest && event.target.closest("[data-town-picker-open], #inspectorTitle span.town-sheet-name");
    if (opener) openTownPicker(opener);
  });

  window.addEventListener("popstate", () => {
    const entryToken = history.state && history.state.townPicker;
    // The address the traversal landed on is the truth: closing the picker here never rewrites it.
    if (townPickerState.overlay && entryToken !== townPickerState.token && !onTownsPage()) dismissTownPicker({ keepUrl: true });
    // Forward onto the entry the picker pushed: open it again rather than show the page with nothing on it.
    if (!townPickerState.overlay && entryToken) openTownPicker(document.querySelector(".town-sheet-name"), { restoreToken: entryToken });
  });
  // A reload or restored tab lands on a picker entry with no picker: drop the marker so Back and Forward behave plainly.
  if (history.state && history.state.townPicker) history.replaceState({ ...history.state, townPicker: undefined }, "", window.location.href);
}

// A town chosen: the town sheet on its About tab, the camera on the town, and the town's About address /places/<slug>/ (one history
// entry above the Places page it was chosen on, so Back returns to Places). "" is the whole forest: no town.
function chooseTown(slug, { automatic = false } = {}) {
  const next = slug && loadedTownBySlug(slug) ? slug : null;
  // Counted when the visitor opens a different town, not for the automatic far-from-the-forest open or a repeat choice.
  if (next && !automatic && next !== state.townSlug && typeof trackGaScreenView === "function") trackGaScreenView("Town");
  // The camera goes straight to the town below: no refit to the whole forest on the way (one move, not two).
  // Its own render is skipped: it would sync the address to the town before this choice and push a second entry; the render below draws the chosen town.
  dismissTownPicker({ refit: false, render: false, keepUrl: true, toTown: Boolean(next) });
  state.townSlug = next;
  state.townCameraMovedFor = null;
  state.townTab = "about";
  state.townNotFound = false;
  state.townArrivalPending = false;
  if (next) setOverviewFilters(everythingFilterKeys(), { persist: false, render: false });
  else setOverviewFilters(loadStoredOverviewFilters(), { persist: false, render: false });
  const overviewPath = nearbyOverviewPath();
  const url = `${overviewPath}${searchStringForPath(overviewPath)}`;
  if (!isOverviewScreenActive()) goToInitialView(true, { render: false });
  // Opening a town slides in like opening a place (Back from it slides the Places list in again).
  selectOverview(next ? "forward" : true);
  // A different town starts at the top of its own panel, not part-way down the last one (a neighbouring place tapped at the foot of About).
  const scroller = document.querySelector(".inspector-scroll");
  if (scroller && next) scroller.scrollTop = 0;
  // The render above may already have pushed the town's address (the towns map, a place's "Located in" row, a neighbouring town): a second push
  // left two entries for it, and the first Back went nowhere. That entry is only given the town's own address.
  // A pushed entry is one deeper, so the header Back (and its label) retraces to where the town was opened from.
  const replacing = window.location.pathname === overviewPath;
  writeHistoryEntry(replacing ? "replaceState" : "pushState", { ...(history.state || {}), ...(replacing ? {} : { [NAV_DEPTH_KEY]: navDepth() + 1 }) }, url);
  ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS, deliberate: true });
}
