// Epping Forest Finds — Settings: the settings screen's markup, its location and native data rows, the account rows, and its handlers.
//
// A classic script loaded before js/app.js (see app.html). It holds function declarations only,
// so it runs no code at load time; every value these functions read is declared in app.js or an
// earlier script, and they are first called once boot() has begun.

// A deliberate Always choice in Settings may apply to the very same active destination on Back.
// This is a one-shot in-memory intent, not a preference to resume navigation on ordinary history restores.
let settingsDirectionsTarget = null;
let settingsDirectionsChange = null;
function consumeSettingsDirectionsChange(fromSettings, direction) {
  const change = settingsDirectionsChange;
  settingsDirectionsChange = null;
  return Boolean(change && fromSettings && direction === "back" && change.depth === navDepth()
    && map3dPreferenceAlways() && typeof nav3dKeyOf === "function" && change.key === nav3dKeyOf());
}

function openSettings() {
  if (state.selected?.type !== "settings") {
    settingsDirectionsChange = null;
    const ongoing = history.state?.ffWalk || (typeof nav3dOn === "function" && nav3dOn());
    settingsDirectionsTarget = ongoing && typeof PLACES_MAP_VISITS !== "undefined" && PLACES_MAP_VISITS.has(state.selected?.type)
      && typeof nav3dKeyOf === "function" ? { key: nav3dKeyOf(), depth: navDepth() } : null;
  }
  if (typeof dismissOnboarding === "function") dismissOnboarding();
  if (typeof trackGaScreenView === "function") trackGaScreenView("Settings");
  // Without this the walk-radius slider here showed the tapped group's borrowed radius as if it
  // were the user's own setting.
  exitClusterExpansion();
  clearSelectionClusterRecord();
  state.selected = { type: "settings", item: null };
  setInspectorSelectionChrome({ emoji: headerUiIconHtml("settings"), showBack: true, preserveNavHighlight: true });
  setNavScreenActive(els.settingsToggle);
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = "Settings";
  els.inspectorType.textContent = "App preferences";
  transitionInspectorBody(settingsFormHtml(), "forward");
  bindSettingsHandlers();
  fillSettingsAccount();
  if (typeof communityNameForgetFocus === "function") communityNameForgetFocus();
  if (typeof communityNameSync === "function") communityNameSync();
  springInspectorBack();
  updateCompassOverlay();
  syncHashFromSelection();
  requestDraw();
}

// window.ForestFindsCookieConsent (cookie-consent.js) is the one store of truth for the GA
// cookie banner's choice -- read through it rather than localStorage directly so Settings always
// agrees with whatever the banner itself last recorded.
function analyticsStatusLabel() {
  const choice = analyticsChoice();
  return choice === "granted" ? "on" : choice === "denied" ? "off" : "not yet decided";
}

// A request that has been asked but not answered is neither on nor off: saying "off" next to a
// "Use my location" button right after someone allowed location contradicted what they just did.
function locationLookupPending() {
  return !hasRealLocation() && typeof locationRequestPending !== "undefined" && locationRequestPending;
}

function locationStatusLabel() {
  if (locationLookupPending()) return "finding you…";
  return hasRealLocation() ? "on" : "off";
}

// The one place a person who said not now can turn location on later, so no ask ever has to be
// repeated unprompted. A permission refused below the app is explained rather than re-requested.
function setupSettingsLocationRow() {
  const button = document.getElementById("settingsLocateButton");
  const note = document.getElementById("locationBlockedNote");
  if (!button) return;
  if (!Native.geolocation) {
    button.hidden = true;
    return;
  }
  Native.locationPermissionState().then((permission) => {
    if (permission !== "denied" || hasRealLocation() || !button.isConnected) return;
    locationRequestRefusal = "denied";
    syncSettingsLocationRow();
  });
  button.addEventListener("click", () => {
    rememberLocationChoice("granted");
    locationRequestRefusal = null;
    // The request's start hides this button (syncSettingsLocationRow), which also moves focus to the
    // status line so a keyboard or screen-reader user is not dropped onto the page body.
    locateUser({ initial: false, preserveSelection: true });
  });
}

// The native app's own update line: its data comes from the binary plus whatever the website has
// published since (Native.data), and is checked once a day without anyone asking.
function nativeDataHtml() {
  const checked = Native.data.lastChecked();
  const when = checked ? new Date(checked).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "not yet";
  return `<div class="settings-refresh">
        <h4 class="settings-section-title">Map data</h4>
        <p class="settings-description">Showing map data ${escapeHtml(String(Native.data.activeVersion || ""))}. Last checked for updates: ${escapeHtml(when)}. New data is used the next time the app starts.</p>
        <button id="nativeDataCheckButton" class="button button-ghost button-small settings-btn" type="button">Check for map updates</button>
        <p id="nativeDataStatus" class="report-note" role="status" aria-live="polite" hidden></p>
      </div>`;
}

function setupNativeDataRow() {
  const button = document.getElementById("nativeDataCheckButton");
  const status = document.getElementById("nativeDataStatus");
  if (!button || !Native.data) return;
  button.addEventListener("click", async () => {
    button.disabled = true;
    button.textContent = "Checking…";
    const result = await Native.data.checkForUpdates({ force: true });
    button.disabled = false;
    button.textContent = "Check for map updates";
    if (status) {
      status.textContent = NATIVE_DATA_STATUS_TEXT[result.status] || NATIVE_DATA_STATUS_TEXT.failed;
      status.hidden = false;
    }
  });
}

const MOTION_GRANTED_TEXT = "Motion access is on. Lift your phone to tilt the map.";
const MOTION_NO_DATA_TEXT = "This browser allowed motion access but isn't sending motion data, so the map cannot follow your phone. Try another browser.";
const MOTION_DENIED_TEXT = "Motion access was turned down. Close and reopen your browser, then tap Turn on 3D view to be asked again.";

function setupSettingsMotionRow() {
  const button = document.getElementById("settingsMotionButton");
  if (!button) return;
  let pending = false;
  button.addEventListener("click", async () => {
    // A second tap while the system prompt is open must not ask again.
    if (pending) return;
    pending = true;
    button.setAttribute("aria-disabled", "true");
    try { localStorage.removeItem(MOTION_CHOICE_KEY); } catch {}
    // A stored refusal would only be answered "denied" without a prompt; a deliberate tap asks afresh.
    if (state.compassPermission === "denied") {
      state.compassPermission = "unknown";
      try { localStorage.removeItem(COMPASS_PERMISSION_KEY); } catch {}
    }
    // Straight from the tap, so iOS allows its system prompt.
    const since = performance.now();
    await requestCompassPermissionIfNeeded({ fromGesture: true });
    const asked = state.compassPermission === "granted";
    const granted = asked && await motionDataArrives(since);
    pending = false;
    const status = document.getElementById("settingsMotionStatus");
    const text = document.getElementById("settingsMotionText");
    if (!status) return;
    // The row is updated in place, never re-rendered, so focus has somewhere to stay.
    status.textContent = granted ? MOTION_GRANTED_TEXT : asked ? MOTION_NO_DATA_TEXT : MOTION_DENIED_TEXT;
    status.hidden = false;
    if (text) text.hidden = true;
    button.removeAttribute("aria-disabled");
    status.focus();
    if (granted) button.hidden = true;
  });
}

// Keeps an open Settings screen's location row in step with a request that has just answered. A
// refusal (locationRequestRefusal, js/permission-asks.js) is said on the row: a denied permission
// takes the button away, since asking again cannot succeed, and a failed request keeps it.
function syncSettingsLocationRow() {
  // A location answer also changes what the tree alerts row can say.
  if (typeof treeAlertsReadStatus === "function") treeAlertsReadStatus();
  const status = document.getElementById("locationStatus");
  if (status) status.textContent = locationStatusLabel();
  const button = document.getElementById("settingsLocateButton");
  if (!button) return;
  const refusal = hasRealLocation() ? null : locationRequestRefusal;
  const willHide = hasRealLocation() || refusal === "denied" || locationLookupPending();
  // Focus on the button about to disappear would fall to <body>; the live status line keeps it.
  if (willHide && !button.hidden && document.activeElement === button) {
    document.getElementById("locationStatusLine")?.focus({ preventScroll: true });
  }
  button.disabled = false;
  button.textContent = "Use my location";
  button.hidden = willHide;
  const note = document.getElementById("locationBlockedNote");
  if (note) {
    note.textContent = refusal === "denied" ? locationBlockedMessage()
      : refusal === "failed" ? LOCATION_FAILED_MESSAGE
      : "";
    note.hidden = !refusal;
  }
}

// The slider's floor needs the nearest find to the reader, which is a scan of every dataset and by far the costliest
// part of building the screen. It is remembered for exactly what it was worked out from (where the reader is, which
// filters are on, and the datasets themselves), so the app can do it while idle and opening Settings only reads it.
// Any change to those inputs works it out afresh, so the value shown is always the one a rebuild would give.
let _settingsFloorMemo = null;

function settingsFloorKey() {
  const origin = state.userLocation;
  return {
    where: origin ? `${origin.latitude},${origin.longitude}` : "",
    filters: pointFilterKeysForNearestFallback().join(","),
    sources: [state.trees, state.cows, state.landmarks, state.paths, state.waterFeatures],
    lengths: [state.trees, state.cows, state.landmarks, state.paths, state.waterFeatures].map((source) => source.length).join(","),
  };
}

function settingsFloorMemoCurrent(key) {
  const memo = _settingsFloorMemo;
  return Boolean(memo)
    && memo.key.where === key.where
    && memo.key.filters === key.filters
    && memo.key.lengths === key.lengths
    && memo.key.sources.every((source, index) => source === key.sources[index]);
}

function settingsFloorMinutes() {
  const key = settingsFloorKey();
  if (!settingsFloorMemoCurrent(key)) {
    _settingsFloorMemo = { key, value: ceilWalkingMinutes(walkingRadiusFloorMinutes(state.userLocation)) };
  }
  return _settingsFloorMemo.value;
}

// The walk phrase is offered only to someone who has walks.
function siriPhrasesText() {
  const nearest = "“Take me to the nearest pub in Epping Forest Finds”";
  return walksEnabled() ? `Say ${nearest}, or “Start the Golden Hill walk in Epping Forest Finds”.` : `Say ${nearest}.`;
}

// The walks beta can change while Settings is open (applyFeatureGates, js/app.js).
function syncSettingsSiriPhrases() {
  const phrases = document.getElementById("settingsSiriPhrases");
  if (phrases) phrases.textContent = siriPhrasesText();
}

// The iPhone app's Siri and Action button section, hidden until the shell says this iOS has App Shortcuts (iOS 16).
function siriSettingsHtml() {
  return `<section class="settings-section" id="settingsSiri" hidden>
      <h3 class="settings-section-title">Siri and Action button</h3>
      <p class="settings-description" id="settingsSiriPhrases">${siriPhrasesText()}</p>
      <p class="settings-description">To use the Action button, open iPhone Settings, choose Action Button, then Shortcut, and pick Nearest find.</p>
      <button id="settingsShortcutsButton" class="button button-ghost button-small settings-btn" type="button">Open in Shortcuts</button>
    </section>`;
}

function setupSettingsSiriRow() {
  const section = document.getElementById("settingsSiri");
  if (!section || !Native.siri) return;
  document.getElementById("settingsShortcutsButton").addEventListener("click", () => Native.siri.openShortcuts());
  Native.siri.available().then((available) => { section.hidden = !available; });
}

// How to add the "Nearby" widget, in the iPhone app only (spec/spec-native.md "iPhone widgets").
function widgetSettingsHtml() {
  return `<section class="settings-section">
      <h3 class="settings-section-title">Widget</h3>
      <p class="settings-description">See what is around you without opening the app.</p>
      <details class="settings-troubleshooting">
        <summary>Add the widget</summary>
        <div class="settings-refresh">
        <p class="settings-description"><strong>Home Screen</strong>. Touch and hold an empty space until the icons jiggle. Tap Edit, then Add Widget (on some iPhones, the + button). Choose Epping Forest Finds, pick small, medium or large, then tap Add Widget.</p>
        <p class="settings-description"><strong>Lock Screen</strong>. Touch and hold the Lock Screen, tap Customise, then Lock Screen. Tap the space below the time, choose Epping Forest Finds and add Nearby.</p>
        <p class="settings-description">The widget needs iOS 17 or later.</p>
        </div>
      </details>
    </section>`;
}

// --- Keep screen on (spec/spec-native.md "Walking aids") ----------------------------------------------------------------
// The whole app holds the screen awake while it is in front, unless the Settings switch is off. The app holds it through
// Native.keepAwake; the website through the Screen Wake Lock API.
const KEEP_SCREEN_ON_KEY = "ff-keep-screen-on-v1";
let keepScreenOnChoice = null; // read once; kept here so the switch still works when storage refuses
let wakeLock = null;
let wakeLockPending = false;
let wakeLockWanted = false;
let wakeLockRefused = false; // not asked again until a new moment: the want lapsing, or a walk screen being drawn
let wakeLockDroppedWhilePending = false;

function keepScreenOnEnabled() {
  if (keepScreenOnChoice === null) {
    try { keepScreenOnChoice = localStorage.getItem(KEEP_SCREEN_ON_KEY) !== "0"; } catch { keepScreenOnChoice = true; }
  }
  return keepScreenOnChoice;
}

function setKeepScreenOn(on) {
  keepScreenOnChoice = Boolean(on);
  try { localStorage.setItem(KEEP_SCREEN_ON_KEY, on ? "1" : "0"); } catch {}
  wakeLockRefused = false;
  syncScreenAwake();
}

function webWakeLockSupported() {
  return typeof navigator !== "undefined" && Boolean(navigator.wakeLock) && typeof navigator.wakeLock.request === "function";
}

function keepScreenOnSupported() {
  return Native.keepAwake.supported || webWakeLockSupported();
}

function syncScreenAwake({ retry = false } = {}) {
  if (retry) wakeLockRefused = false;
  const wanted = (typeof document === "undefined" || document.visibilityState !== "hidden") && keepScreenOnEnabled();
  if (Native.keepAwake.supported) Native.keepAwake.set(wanted);
  else if (webWakeLockSupported()) setWakeLock(wanted);
}

// Everything is let go while the app is in the background.
function releaseScreenAwake() {
  Native.keepAwake.set(false);
  setWakeLock(false);
}

// Wired by js/app.js: holds the screen from boot, and again on each return to the app.
function wireKeepScreenOn() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") releaseScreenAwake();
    else syncScreenAwake({ retry: true });
  });
  syncScreenAwake();
}

function setWakeLock(wanted) {
  wakeLockWanted = wanted;
  if (!wanted) {
    wakeLockRefused = false;
    if (wakeLockPending) wakeLockDroppedWhilePending = true;
    const held = wakeLock;
    wakeLock = null;
    if (held) held.release().catch(() => {});
    return;
  }
  if ((wakeLock && !wakeLock.released) || wakeLockPending || wakeLockRefused) return;
  wakeLockPending = true;
  wakeLockDroppedWhilePending = false;
  navigator.wakeLock.request("screen").then((lock) => {
    wakeLockPending = false;
    if (!wakeLockWanted) { lock.release().catch(() => {}); return; }
    wakeLock = lock;
    lock.addEventListener("release", () => { if (wakeLock === lock) wakeLock = null; });
  }, () => {
    wakeLockPending = false;
    // A request the page hid or switched off under is not a refusal of the one wanted now.
    if (wakeLockDroppedWhilePending) { if (wakeLockWanted) setWakeLock(true); }
    else wakeLockRefused = true;
  });
}

function keepScreenOnRowHtml() {
  if (!keepScreenOnSupported()) return "";
  return `<label class="settings-switch"><span><strong>Keep screen on</strong><span class="settings-description">Stays awake while the app is open. Uses more battery.</span></span><input type="checkbox" id="settingsKeepScreenOnToggle"${keepScreenOnEnabled() ? " checked" : ""}></label>`;
}

// The iPhone lock screen switch (js/nearby-lockscreen.js). Its place is kept, hidden while there is nothing to switch,
// so it can arrive or leave while Settings is open.
function nearbyLockSettingHtml() {
  const row = typeof nearbyLockRowHtml === "function" ? nearbyLockRowHtml() : "";
  return `<div id="settingsNearbyLockRow"${row ? "" : " hidden"}>${row}</div>`;
}

function settingsFormHtml() {
  const minutes = state.walkingDistanceMinutes;
  const online = navigator.onLine;
  // The floor keeps the slider from being dragged down to a radius with nothing in it (see
  // walkingRadiusFloorMinutes, js/nav.js); a native <input type="range"> min attribute
  // enforces it directly, so there's no separate clamp to keep in sync here.
  // Snapped up onto the value grid (ceilWalkingMinutes): a range input steps from its own
  // min, so a raw floor like 0.41 would put every reachable value off the grid the label and
  // the pinch gesture use.
  const floorMinutes = settingsFloorMinutes();
  // A floor below a minute means something is close enough to be worth the finer step.
  const stepMinutes = floorMinutes < 1 ? WALKING_RADIUS_FINE_STEP_MINUTES : WALKING_RADIUS_STEP_MINUTES;
  const sliderValue = clamp(minutes, floorMinutes, WALKING_RADIUS_MAX_MINUTES);
  return `<div class="settings-form">
    <p class="settings-intro">A little more you. Make ${Native.isNative ? "Epping Forest Finds" : "Forest Finds"} fit the way you explore.</p>
    <section class="settings-section" id="settingsAccount">
      <h3 class="settings-section-title">Your account</h3>
      <div id="settingsAccountBody">${settingsAccountHtml(typeof communityReadAccount === "function" ? communityReadAccount() : null)}</div>
      <p id="settingsAccountStatus" class="sr-only" role="status"></p>
      <p id="settingsAccountOfflineNote" class="report-note" role="status" hidden></p>
      ${settingsDeleteHtml()}
    </section>
    ${typeof settingsBoardNameHtml === "function" ? settingsBoardNameHtml() : ""}
    <section class="settings-section settings-walking">
      <h3 class="settings-section-title">Walking radius</h3>
      <p class="settings-description">Nearby lists finds within this walking time. Press and hold the map on Nearby to look around another spot.</p>
      <label for="settingsWalkMins" class="settings-label">Walking time
        <span class="walk-radius-row">
          <span class="walk-radius-track-wrap">
            <input type="range" id="settingsWalkMins" class="walk-radius-range"
              min="${floorMinutes}" max="${WALKING_RADIUS_MAX_MINUTES}" step="${stepMinutes}"
              value="${sliderValue}" aria-valuetext="${formatWalkingRadius(sliderValue)}">
          </span>
          <span class="walk-radius-value" id="settingsWalkMinsValue" aria-hidden="true">${formatWalkingRadius(sliderValue)}</span>
        </span>
      </label>
      <p class="source-note walk-radius-floor-note" id="settingsWalkMinsFloorNote" aria-live="polite" hidden>This is as close as it gets — nothing closer to show nearby.</p>
    </section>
    <section class="settings-section">
      <h3 class="settings-section-title">Map setup</h3>
      <p class="settings-description">Choose which categories show in Nearby and on the map.</p>
      <button id="settingsMapSetupButton" class="button button-ghost button-small settings-btn" type="button">Map setup</button>
    </section>
    ${Native.widget && Native.platform !== "android" ? widgetSettingsHtml() : ""}
    ${Native.siri ? siriSettingsHtml() : ""}
    <section class="settings-section settings-appearance">
      <h3 class="settings-section-title">Appearance</h3>
      <fieldset class="settings-segmented" aria-describedby="settingsAppearanceHelp">
        <legend class="settings-label">Colour theme</legend>
        <div class="settings-segments">${appearanceOptionsHtml()}</div>
      </fieldset>
      <p id="settingsAppearanceHelp" class="settings-description">Auto follows your phone’s light or dark setting.</p>
      ${nearbyLockSettingHtml()}
      <fieldset class="settings-segmented" aria-describedby="settingsMap3dHelp">
        <legend class="settings-label">3D view</legend>
        <div class="settings-segments">${map3dOptionsHtml()}</div>
      </fieldset>
      <p id="settingsMap3dHelp" class="settings-description">Auto shows 3D forest and Places overviews, with 2D directions that tilt with your phone. Always uses 3D wherever available. Off keeps the map flat.</p>
      ${typeof nav3dSettingHtml === "function" ? nav3dSettingHtml() : ""}
      ${keepScreenOnRowHtml()}
    </section>
    <section class="settings-section">
      <h3 class="settings-section-title">Reminders</h3>
      <label class="community-nudge-setting settings-switch"><span><strong>Tree check reminders</strong><span class="settings-description">${treeCheckDescriptionHtml()}</span></span><input type="checkbox" id="communityNudgeToggle"${communityNudgesOn() ? " checked" : ""}></label>${Native.treeAlerts ? `
      <div id="treeAlertsRow" class="tree-alerts-row">${treeAlertsRowHtml()}</div>` : ""}
    </section>
    <section class="settings-section">
      <h3 class="settings-section-title">Privacy</h3>
      <p id="locationStatusLine" class="settings-description" role="status" aria-live="polite" tabindex="-1">Location: <strong id="locationStatus">${locationStatusLabel()}</strong>. Used on this device to centre the map on you and measure distances.</p>
      <p id="locationBlockedNote" class="report-note" role="status" aria-live="polite" tabindex="-1" hidden></p>
      <button id="settingsLocateButton" class="button button-ghost button-small settings-btn" type="button"${hasRealLocation() || locationLookupPending() ? " hidden" : ""}>Use my location</button>
      ${settingsMotionRowHtml()}
      <p class="settings-description">Usage analytics: <strong id="analyticsStatus">${analyticsStatusLabel()}</strong>. Anonymous usage data, including your position while the app is open, and Google Analytics cookies. <a href="/terms.html" target="_blank" rel="noopener">Privacy Policy</a></p>
      ${trackerExistingUserId() ? `<p class="settings-description">Your anonymous ID, for a data access or deletion request: <code id="analyticsIdDisplay">${escapeHtml(trackerExistingUserId())}</code></p>` : ""}
      <button id="analyticsToggle" class="button button-ghost button-small settings-btn" type="button">${analyticsChoice() === "granted" ? "Turn off usage analytics" : "Turn on usage analytics"}</button>
      <p class="settings-description">Places you've visited: <strong id="visitLogStatus">${visitLogEnabled() ? "On" : "Off"}</strong>. Remembers on this device, only while the app is open, which places you've been within about 15 metres of, and which veteran trees within about 10 metres. Not verified, earns nothing, never leaves your phone. Turning it off keeps what is saved; Clear deletes it.</p>
      <div class="settings-refresh-row" id="visitLogActions">
        <button id="visitLogToggle" class="button button-ghost button-small settings-btn" type="button">${visitLogEnabled() ? "Turn off visit history" : "Turn on visit history"}</button>
        <button id="visitLogClear" class="button button-ghost button-small settings-btn" type="button">Clear visit history</button>
      </div>
      <div id="visitLogConfirm" role="alertdialog" aria-label="Clear visit history?" aria-describedby="visitLogConfirmText" hidden>
        <p class="report-note" id="visitLogConfirmText">Clear your visit history? This deletes the record of places and veteran trees you've been near from this device. It can't be undone.</p>
        <div class="settings-refresh-row">
          <button id="visitLogKeep" class="button button-ghost button-small settings-btn" type="button">Keep it</button>
          <button id="visitLogConfirmClear" class="button button-ghost button-small settings-btn" type="button">Yes, clear it</button>
        </div>
      </div>
      <p id="visitLogNote" class="report-note" role="status" aria-live="polite" hidden></p>
    </section>
    <section class="settings-section">
      <h3 class="settings-section-title">About</h3>
      <p class="settings-description">App version: <span id="appVersionDisplay" class="app-version-display">${escapeHtml(state.swVersion || APP_VERSION)}</span></p>
      ${Native.isNative ? "" : offlineSaveStatusHtml()}
      ${Native.isNative ? "" : appUpdateStatusHtml()}
      <p class="settings-description">Vibe coded by <a href="https://simonmcmanus.com" target="_blank" rel="noopener noreferrer">Simon McManus</a>. <a href="https://simonmcmanus.com/posts/building-epping-forest-finds/" target="_blank" rel="noopener noreferrer">How Epping Forest Finds was built</a>.</p>
      <p class="settings-description">Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></p>
      <p class="settings-description">Contains Environment Agency information &copy; Environment Agency and database right, under the <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener noreferrer">Open Government Licence</a></p>
      <p class="settings-description">Species of protected trees on the 3D map are from Epping Forest District Council.</p>
      <p class="settings-description">National Trees Outside Woodland map &copy; Forestry Commission, under the <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener noreferrer">Open Government Licence</a></p>
      <p id="dataUpdateNote" class="report-note"${state.dataUpdateAvailable ? "" : " hidden"}>New map data has been downloaded. <button id="dataUpdateReloadButton" class="inline-text-button" type="button">Reload now</button> to see it.</p>
      ${Native.data ? nativeDataHtml() : ""}
      <details class="settings-troubleshooting" id="settingsTroubleshooting">
        <summary>Troubleshooting</summary>
        <div class="settings-refresh"${Native.isNative ? " hidden" : ""}>
        <div class="settings-refresh-row">
          <button id="refreshDataButton" class="button button-ghost button-small settings-btn" type="button"${online ? "" : " disabled"}>Refresh data</button>
          <button id="refreshAppButton" class="button button-ghost button-small settings-btn" type="button"${online ? "" : " disabled"}>Refresh app</button>
          <button id="refreshAllButton" class="button button-ghost button-small settings-btn" type="button"${online ? "" : " disabled"}>Refresh both</button>
        </div>
        <p class="settings-description"><strong>Data</strong> updates trees, paths and places. <strong>App</strong> reloads the app itself. <strong>Both</strong> refreshes everything. Your preferences stay with you.</p>
        <p id="refreshStatus" class="report-note" role="status" aria-live="polite" hidden></p>
        <p id="refreshOfflineNote" class="report-note report-offline-note"${online ? " hidden" : ""}>Refreshing needs an internet connection — you\'re offline right now.</p>
        </div>
      </details>
    </section>
  </div>`;
}

// Visit history (js/visit-log.js): the on/off switch and the two-step "Clear visit history". Turning it off stops recording and
// keeps what is there; clearing deletes it.
function setupSettingsVisitLogRow() {
  const toggle = document.getElementById("visitLogToggle");
  const clear = document.getElementById("visitLogClear");
  const confirmBox = document.getElementById("visitLogConfirm");
  const note = document.getElementById("visitLogNote");
  if (!toggle || !clear || !confirmBox) return;
  const say = (text) => { if (note) { note.textContent = text; note.hidden = !text; } };
  const closeConfirm = () => { confirmBox.hidden = true; clear.hidden = false; };
  toggle.addEventListener("click", () => {
    const on = !visitLogEnabled();
    if (!setVisitLogEnabled(on)) { say("Couldn't save that on this device."); return; }
    toggle.textContent = on ? "Turn off visit history" : "Turn on visit history";
    const status = document.getElementById("visitLogStatus");
    if (status) status.textContent = on ? "On" : "Off";
    say("");
  });
  clear.addEventListener("click", () => {
    if (!hasStoredVisitLog()) { say("Nothing to clear."); return; }
    say("");
    clear.hidden = true;
    confirmBox.hidden = false;
    document.getElementById("visitLogKeep").focus();
  });
  document.getElementById("visitLogKeep").addEventListener("click", () => { closeConfirm(); clear.focus(); });
  confirmBox.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeConfirm();
    clear.focus();
  });
  document.getElementById("visitLogConfirmClear").addEventListener("click", () => {
    const cleared = typeof visitTracker !== "undefined" ? visitTracker.clear() : clearVisitLog();
    closeConfirm();
    say(cleared ? "Visit history cleared." : "Couldn't save that on this device.");
    clear.focus();
  });
}

// Deleting the account (communityDeleteAccount, js/community.js). The phase outlives the screen, so leaving and coming
// back shows where it got to. It sits outside #settingsAccountBody, whose repaints must not close an open question.
let settingsDeletePhase = "idle"; // "idle" | "confirm" | "deleting" | "failed" | "ended" | "done"

const SETTINGS_DELETE_MESSAGES = {
  failed: "We couldn't delete everything. Try again.",
  ended: "Your sign-in ended. Sign in again to delete your account.",
  done: "Your account has been deleted and you have been signed out.",
};
const SETTINGS_OFFLINE_DELETE_NOTE = "You're offline. Deleting your account needs an internet connection.";

function settingsDeleteHtml() {
  return `<div id="settingsDelete" hidden>
        <div id="settingsDeleteStart">
          <p class="settings-description">Delete your account and everything we hold for it.</p>
          <button id="settingsDeleteButton" class="button button-ghost button-small settings-btn" type="button">Delete account</button>
        </div>
        <div id="settingsDeleteConfirm" role="alertdialog" aria-label="Delete your account?" aria-describedby="settingsDeleteConfirmText" hidden>
          <p class="report-note" id="settingsDeleteConfirmText">Delete your account? This removes your sign-in, coins, reports and photos from our servers. It can't be undone.</p>
          <div class="settings-refresh-row">
            <button id="settingsDeleteKeep" class="button button-ghost button-small settings-btn" type="button">Keep it</button>
            <button id="settingsDeleteYes" class="button button-ghost button-small settings-btn" type="button">Yes, delete it</button>
          </div>
        </div>
        <p id="settingsDeleteNote" class="report-note" role="status" tabindex="-1" hidden></p>
      </div>`;
}

function settingsSyncDelete() {
  const wrap = document.getElementById("settingsDelete");
  if (!wrap || typeof communityReadAccount !== "function") return;
  const account = Native.auth ? Native.auth.account : communityReadAccount();
  const signedIn = Boolean(account && account.signedIn);
  if (signedIn && (settingsDeletePhase === "done" || settingsDeletePhase === "ended")) settingsDeletePhase = "idle";
  const phase = settingsDeletePhase;
  const asking = phase === "confirm" || phase === "deleting";
  const over = phase === "done" || phase === "ended";
  wrap.hidden = !signedIn && !over && phase !== "deleting";
  document.getElementById("settingsDeleteStart").hidden = asking || over;
  document.getElementById("settingsDeleteConfirm").hidden = !asking;
  const offline = !navigator.onLine;
  document.getElementById("settingsDeleteButton").disabled = offline;
  document.getElementById("settingsDeleteKeep").disabled = phase === "deleting";
  const yes = document.getElementById("settingsDeleteYes");
  yes.disabled = offline || phase === "deleting";
  yes.textContent = phase === "deleting" ? "Deleting…" : "Yes, delete it";
  const note = document.getElementById("settingsDeleteNote");
  const text = offline && !over && phase !== "deleting" ? SETTINGS_OFFLINE_DELETE_NOTE : SETTINGS_DELETE_MESSAGES[phase] || "";
  if (note.textContent !== text) note.textContent = text;
  note.hidden = !text;
}

function settingsSetDeletePhase(phase, focusId) {
  settingsDeletePhase = phase;
  settingsSyncDelete();
  const target = focusId && document.getElementById(focusId);
  if (target) target.focus();
}

function setupSettingsDeleteRow() {
  const wrap = document.getElementById("settingsDelete");
  if (!wrap) return;
  // A failure or a finished question is not carried into a new visit to the screen.
  if (settingsDeletePhase !== "deleting") settingsDeletePhase = "idle";
  const keep = () => settingsSetDeletePhase("idle", "settingsDeleteButton");
  document.getElementById("settingsDeleteButton").addEventListener("click", () => settingsSetDeletePhase("confirm", "settingsDeleteKeep"));
  document.getElementById("settingsDeleteKeep").addEventListener("click", keep);
  document.getElementById("settingsDeleteConfirm").addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (settingsDeletePhase === "confirm") keep();
  });
  document.getElementById("settingsDeleteYes").addEventListener("click", async () => {
    if (settingsDeletePhase !== "confirm") return;
    settingsSetDeletePhase("deleting");
    const result = await communityDeleteAccount();
    settingsDeletePhase = result === "deleted" ? "done" : result === "signedOut" ? "ended" : "failed";
    settingsRepaintAccount();
    settingsSetDeletePhase(settingsDeletePhase, "settingsDeleteNote");
  });
  window.removeEventListener("online", settingsSyncDelete);
  window.removeEventListener("offline", settingsSyncDelete);
  window.addEventListener("online", settingsSyncDelete);
  window.addEventListener("offline", settingsSyncDelete);
  settingsSyncDelete();
}

// Auto / Light / Dark (js/theme.js owns the stored choice and applies it). Plain radios in one group, so
// the arrow keys move between them and the screen reader hears "Auto, 1 of 3".
const APPEARANCE_OPTIONS = [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]];

function appearanceChoice() {
  return typeof ForestFindsTheme !== "undefined" ? ForestFindsTheme.choice() : "auto";
}

function appearanceOptionsHtml() {
  const chosen = appearanceChoice();
  return APPEARANCE_OPTIONS.map(([value, label]) =>
    `<label class="settings-segment"><input type="radio" name="settingsAppearance" value="${value}"${value === chosen ? " checked" : ""}><span>${label}</span></label>`).join("");
}

// Same keyboard-accessible segmented control as Colour theme.
function map3dOptionsHtml() {
  const chosen = map3dPreferenceMode();
  return [["auto", "Auto"], ["always", "Always"], ["off", "Off"]].map(([value, label]) =>
    `<label class="settings-segment"><input type="radio" name="settingsMap3d" value="${value}"${value === chosen ? " checked" : ""}><span>${label}</span></label>`).join("");
}

function setupSettingsAppearanceRow() {
  for (const input of document.querySelectorAll('input[name="settingsAppearance"]')) {
    input.addEventListener("change", () => {
      if (input.checked && typeof ForestFindsTheme !== "undefined") ForestFindsTheme.set(input.value);
    });
  }
}

// The way back to the 3D view for someone who declined its card (MOTION_CHOICE_KEY). Only iPhone
// browsers need the ask; once motion access is granted the row is gone. A refusal is remembered until the
// browser is closed, so that case says to reopen it, and the button asks again.
function settingsMotionRowHtml() {
  if (!compassPermissionCanBeRequested() || state.compassPermission === "granted") return "";
  const text = state.compassPermission === "denied" ? MOTION_DENIED_TEXT : "Allow it for the compass and 3D map motion.";
  return `<div id="settingsMotionRow"${map3dPreferenceOn() ? "" : " hidden"}>
        <p id="settingsMotionText" class="settings-description"><strong>Motion access</strong>. ${text}</p>
        <p id="settingsMotionStatus" class="report-note" role="status" aria-live="polite" tabindex="-1" hidden></p>
        <button id="settingsMotionButton" class="button button-ghost button-small settings-btn" type="button">Turn on 3D view</button>
      </div>`;
}

const SETTINGS_OFFLINE_SIGNIN_NOTE = "You're offline. Signing in needs an internet connection.";
const SETTINGS_OFFLINE_SIGNOUT_NOTE = "You're offline. Signing out needs an internet connection.";

// True only for a "not in the beta" answer received since `since`: a stored one, or one left standing because
// the request failed or the device is offline, never tells a signed-in person they are outside the beta. Nor does
// one the server marked unsure (it could not check).
function settingsNotInBeta(since) {
  const answer = typeof communityFeatureCache === "function" ? communityFeatureCache() : null;
  return Boolean(answer && !answer.community && !answer.unsure && answer.at >= since);
}

function settingsSetAccountNote(text) {
  const note = document.getElementById("settingsAccountOfflineNote");
  if (!note) return;
  note.textContent = text;
  note.hidden = !text;
  // The note sits under the controls, so it can be below the fold of the panel.
  if (text) note.scrollIntoView({ block: "nearest" });
}

// Puts focus lost to a repaint on the new account control, unless the person has moved on, and says how signing in or
// out ended. While sign-in is still under way the wish is kept for the repaint that ends it.
function settingsFollowAccountFocus(body) {
  const active = document.activeElement;
  if (active && active !== document.body && !body.contains(active)) { body.focusDue = false; return; }
  const control = body.querySelector("#settingsSignOut, #settingsSignIn:not([disabled]), .community-signin-cancel");
  if (!control) return;
  control.focus({ preventScroll: true });
  if (control.classList.contains("community-signin-cancel")) return;
  body.focusDue = false;
  const account = Native.auth && Native.auth.account;
  const status = document.getElementById("settingsAccountStatus");
  // The web has no Native.auth, so its name is the remembered account's; with no name there is nothing to announce.
  const name = (Native.auth ? account : communityReadAccount())?.name;
  if (status) status.textContent = control.id !== "settingsSignOut" ? (!account && body.wasSignedIn ? "Signed out" : "") : name ? `Signed in as ${name}` : "";
}

function settingsClearOfflineNote() {
  settingsSetAccountNote("");
}

// Unchanged markup is left alone so a keyboard user's focus (and the offline note) survives a repaint.
function settingsSetAccountBody(body, html) {
  settingsSyncDelete();
  if (body.innerHTML === html) return;
  // A repaint replaces the button the person pressed, so the focus goes on to the control that took its place.
  if (body.contains(document.activeElement)) body.focusDue = true;
  // "Signed out" is only news to someone who was signed in, including across the repaints of a sign-out.
  body.wasSignedIn = Boolean(body.querySelector("#settingsSignOut") || (body.focusDue && body.wasSignedIn));
  body.innerHTML = html;
  settingsClearOfflineNote();
  if (body.focusDue) settingsFollowAccountFocus(body);
}

// On the web Sign in, Sign out and Merge leave the app, which offline would end on a browser error page.
function setupSettingsAccountRow() {
  const body = document.getElementById("settingsAccountBody");
  if (!body || Native.isNative) return;
  body.addEventListener("click", (event) => {
    const control = !navigator.onLine && event.target.closest("#settingsSignIn, #settingsSignOut, #settingsMerge");
    if (!control) return;
    event.preventDefault();
    settingsSetAccountNote(control.id === "settingsSignOut" ? SETTINGS_OFFLINE_SIGNOUT_NOTE : SETTINGS_OFFLINE_SIGNIN_NOTE);
  });
  window.removeEventListener("online", settingsClearOfflineNote);
  window.addEventListener("online", settingsClearOfflineNote);
}

// The Settings sign-in control. Drawn at once from the last known account (so the screen never flashes an
// empty section), then corrected once /api/auth/me has answered. A sign-in is a full page load through the
// provider and comes back to Settings.
function settingsAccountHtml(account, note = "", notInBeta = false) {
  const early = typeof communityEnabled === "function" && communityEnabled();
  const noteHtml = note ? `<p class="report-note" role="status">${escapeHtml(note)}</p>` : "";
  const notInBetaHtml = notInBeta ? `<p class="settings-description">This account is not in the beta. If you joined with a different one, sign out and sign in with that one.</p>` : "";
  // The app signs in through the system browser and a token (Native.auth, spec-native.md "Native sign-in
  // (client)"); where the shell lacks that support it says so. There is no Merge here: the server refuses it.
  if (Native.isNative && !Native.auth) {
    return `<p class="settings-description">Signing in is not available in the app yet. Your Community coins are kept on this device.</p>${noteHtml}`;
  }
  if (Native.auth) {
    if (account && account.signedIn) {
      return `<p class="settings-description">${accountAvatarHtml(account)}Signed in as <strong>${escapeHtml(account.name)}</strong>. Your coins follow you to any device you sign in on.${early ? " You have early access to Community." : ""}</p>${notInBetaHtml}
      <button id="settingsSignOut" class="button button-ghost button-small settings-btn" type="button" data-action="native-signout">Sign out</button>${noteHtml}`;
    }
    const failed = typeof communityNativeSigninNote === "function" ? communityNativeSigninNote() : "";
    return `<p class="settings-description">Sign in to keep your Community coins on any device. You can still use the app without signing in.</p>
    ${communityNativeSigninButtonHtml("button settings-btn", "Sign in").replace('id="nativeSigninButton"', 'id="settingsSignIn"')}${noteHtml || (failed ? `<p class="report-note" role="status">${escapeHtml(failed)}</p>` : "")}`;
  }
  if (account && account.signedIn) {
    return `<p class="settings-description">${accountAvatarHtml(account)}Signed in as <strong>${escapeHtml(account.name)}</strong>. Your coins follow you to any device you sign in on.${early ? " You have early access to Community." : ""}</p>${notInBetaHtml}
      <a id="settingsSignOut" class="button button-ghost button-small settings-btn settings-btn-link" href="/api/auth/logout?return=/settings">Sign out</a>
      <p class="settings-description">Used a different login on another device? Sign in with it here to bring its coins and devices into this account.</p>
      <a id="settingsMerge" class="button button-ghost button-small settings-btn settings-btn-link" href="/api/auth/login?return=/settings&amp;merge=1">Merge another sign-in</a>${noteHtml}`;
  }
  if (early) {
    return `<p class="settings-description">You have early access to Community. Sign in to keep your coins on any device.</p>
    <a id="settingsSignIn" class="button settings-btn settings-btn-link" href="/api/auth/login?return=/settings">Sign in</a>${noteHtml}`;
  }
  // Email updates are offered only when the answer is that Community is off; while it is unknown (no cache yet,
  // or the features request failed) a beta member must not be shown the prompt.
  if (typeof communityFeaturesKnown === "function" && !communityFeaturesKnown()) {
    return `<p class="settings-description">Sign in to keep your Community coins on any device. You can still use the app without signing in.</p>
    <a id="settingsSignIn" class="button settings-btn settings-btn-link" href="/api/auth/login?return=/settings">Sign in</a>${noteHtml}`;
  }
  return `<p class="settings-description">Already in the beta? Sign in with the same account you used to join.</p>
    <a id="settingsSignIn" class="button settings-btn settings-btn-link" href="/api/auth/login?return=/settings">Sign in</a>
    <p class="settings-description">Not in the beta yet? The sign-up below also lets you choose the weekly Ledger by email.</p>
    <a id="settingsSignup" class="button button-ghost button-small settings-btn settings-btn-link" href="/#signup" target="_blank" rel="noopener">Join the beta</a>${noteHtml}`;
}

function takeMergeOutcome() {
  try {
    const match = /(?:^|;\s*)ff_merge_result=([a-z]+)/.exec(document.cookie || "");
    if (match) {
      document.cookie = "ff_merge_result=; Path=/; Max-Age=0";
      if (SETTINGS_MERGE_MESSAGES[match[1]]) settingsMergeOutcome = match[1];
    }
  } catch {}
  return settingsMergeOutcome;
}

// Redraws the account section from what is known, without asking the network (sign-in progress changed).
function settingsRepaintAccount(featuresSince = Infinity) {
  const body = document.getElementById("settingsAccountBody");
  if (!body || typeof communityReadAccount !== "function") return;
  const account = Native.auth ? Native.auth.account : communityReadAccount();
  settingsSetAccountBody(body, settingsAccountHtml(account, "", settingsNotInBeta(featuresSince)));
  if (typeof communityNameSync === "function") communityNameSync();
}

// Native sign-in happens without a page load, so the open screen asks again with the new token, after any
// request already sent without it.
async function settingsRecheckBeta() {
  if (!document.getElementById("settingsAccountBody")) return;
  await Promise.resolve(communityFeaturesInflight).catch(() => {});
  const since = Date.now();
  await communityRefreshFeatures();
  settingsRepaintAccount(since);
}

async function fillSettingsAccount() {
  if (!document.getElementById("settingsAccountBody") || typeof communityRefreshAccount !== "function") return;
  const merge = takeMergeOutcome();
  let result = "failed";
  const openedAt = Date.now();
  let featuresSince = Infinity; // set once this screen's features request has settled
  const features = typeof communityRefreshFeatures === "function" ? Promise.resolve().then(communityRefreshFeatures).catch(() => {}) : Promise.resolve();
  let full = null;
  try {
    full = communityRefreshAccount();
    result = await communityAccountAnswered;
  } catch {}
  // Show who is signed in as soon as the account answers; the feature answer can take up to its timeout and only
  // corrects the email updates prompt afterwards.
  const render = () => {
    const body = document.getElementById("settingsAccountBody");
    if (!body) return false; // the screen was left while we waited
    const account = communityReadAccount();
    let note = result === "failed" && account && account.signedIn ? "Couldn't check who is signed in just now." : "";
    if (merge) note = SETTINGS_MERGE_MESSAGES[merge];
    // A failed account check leaves who is signed in unconfirmed, so nothing is said about their beta access.
    settingsSetAccountBody(body, settingsAccountHtml(account, note, result !== "failed" && settingsNotInBeta(featuresSince)));
    if (typeof communityNameSync === "function") communityNameSync();
    return true;
  };
  if (!render()) return;
  features.then(() => { featuresSince = openedAt; render(); });
  // The device link finishes after the name is shown; it only matters if the refresh ends up failing or changing the account.
  if (full) full.then((final) => { result = final; render(); }, () => {});
  // Merged devices change the points: bring this device's score and log up to date.
  if (merge === "merged") { try { await Promise.all([communityRefreshScore(true), communityRefreshLog()]); } catch {} }
}

function bindSettingsHandlers() {
  refreshSettingsVersionDisplay();
  for (const input of document.querySelectorAll('input[name="settingsMap3d"]')) {
    input.addEventListener("change", () => {
      if (!input.checked) return;
      setMap3dPreferenceMode(input.value);
      if (typeof placesMap3d === "object") placesMap3d.manualFlatAt = null;
      settingsDirectionsChange = input.value === "always" ? settingsDirectionsTarget : null;
      const on = map3dPreferenceOn();
      if (!on) forgetKeptPlacesEngine().catch(() => {});
      // Motion and navigation remain available in Auto, but never when all 3D is off.
      const motionRow = document.getElementById("settingsMotionRow");
      if (motionRow) motionRow.hidden = !on;
      const navRow = document.getElementById("settingsNav3dRow");
      if (navRow) navRow.hidden = !on;
      if (typeof nav3dStop === "function" && input.value !== "always") nav3dStop();
      if (!on && typeof offline3dStop === "function") offline3dStop();
      // Turned back on, what was saved may have gone with it (the engine is given up above).
      if (on && typeof nav3dPreferenceOn === "function" && typeof offline3dSwitched === "function") offline3dSwitched(nav3dPreferenceOn());
    });
  }
  const nav3dToggle = document.getElementById("settingsNav3dToggle");
  if (nav3dToggle) nav3dToggle.addEventListener("change", () => {
    setNav3dPreference(nav3dToggle.checked);
    if (typeof offline3dSwitched === "function") offline3dSwitched(nav3dToggle.checked);
  });
  if (typeof bindOffline3dSetting === "function") bindOffline3dSetting();
  const lockRow = document.getElementById("settingsNearbyLockRow");
  if (lockRow) lockRow.addEventListener("change", (event) => nearbyLockSet(event.target.checked));
  const screenToggle = document.getElementById("settingsKeepScreenOnToggle");
  if (screenToggle) screenToggle.addEventListener("change", () => setKeepScreenOn(screenToggle.checked));
  const mapSetupButton = document.getElementById("settingsMapSetupButton");
  if (mapSetupButton) mapSetupButton.addEventListener("click", () => openFiltersScreen());
  const range = document.getElementById("settingsWalkMins");
  if (range) {
    // If the floor has grown since this radius was last set (e.g. the user has moved
    // somewhere sparser), the browser silently clamps the slider's own displayed value to
    // its new min -- reconcile state.walkingDistanceMinutes to match so the ring, list, and
    // camera fit all agree with what's actually shown.
    const floorMinutes = Number(range.min);
    if (state.walkingDistanceMinutes < floorMinutes) {
      applyWalkingRadiusChange(floorMinutes, { animate: !prefersReducedMotion() });
    }

    const valueLabel = document.getElementById("settingsWalkMinsValue");
    const floorNote = document.getElementById("settingsWalkMinsFloorNote");

    // applyWalkingRadiusChange (js/nav.js) is the shared path the list widen button
    // uses: it re-derives the nearest list and re-fits the camera through
    // ensureOverviewTargetsVisible, so the new radius is framed by whichever fit is
    // actually active (heading-up/3D included). This used to run its own flat, centred
    // moveCamera, which the next compass frame then re-fitted on top of.
    // "input" fires continuously while dragging -- animate:false snaps the camera straight
    // to each intermediate fit rather than queuing an animation per tick; "change" fires
    // once on release for the smooth settling motion (default animate:true).
    range.addEventListener("input", () => {
      // Snapped to the same grid the pinch gesture applies, so a fine-step slider (offered
      // when something sits less than a minute away) still lands on whole half-minutes once
      // it is dragged up past a minute.
      const value = roundWalkingMinutes(Number(range.value));
      const label = formatWalkingRadius(value);
      if (valueLabel) valueLabel.textContent = label;
      range.setAttribute("aria-valuetext", label);
      // Revealed only by the person's own move to the floor; opening Settings never shows it.
      if (floorNote) floorNote.hidden = value > floorMinutes;
      applyWalkingRadiusChange(value, { animate: false, ringOnly: true });
    });
    range.addEventListener("change", () => {
      refreshNearbyRadiusView({ ringOnly: true });
    });
  }

  for (const scope of Object.keys(REFRESH_SCOPES)) {
    const button = document.getElementById(REFRESH_SCOPES[scope].buttonId);
    if (button) button.addEventListener("click", () => refreshCachedState(scope));
  }

  const dataReloadButton = document.getElementById("dataUpdateReloadButton");
  if (dataReloadButton) dataReloadButton.addEventListener("click", () => location.reload());

  const analyticsToggle = document.getElementById("analyticsToggle");
  if (analyticsToggle) {
    analyticsToggle.addEventListener("click", () => {
      const granting = analyticsChoice() !== "granted";
      setAnalyticsConsent(granting);
      analyticsToggle.textContent = granting ? "Turn off usage analytics" : "Turn on usage analytics";
      const status = document.getElementById("analyticsStatus");
      if (status) status.textContent = analyticsStatusLabel();
    });
  }
  setupSettingsAccountRow();
  setupSettingsDeleteRow();
  setupSettingsVisitLogRow();
  setupSettingsAppearanceRow();
  setupSettingsSiriRow();
  setupSettingsLocationRow();
  setupSettingsMotionRow();
  setupNativeDataRow();
  treeAlertsReadStatus();
  // Settings HTML is rebuilt fresh every time the screen opens (see openSettings above),
  // so remove before re-adding — otherwise every open leaks another window-level listener.
  window.removeEventListener("online", updateRefreshButtonsOnlineState);
  window.removeEventListener("offline", updateRefreshButtonsOnlineState);
  window.addEventListener("online", updateRefreshButtonsOnlineState);
  window.addEventListener("online", renderOfflineSaveStatus);
  window.addEventListener("online", resumeOfflineSavePolling);
  window.addEventListener("offline", renderOfflineSaveStatus);
  window.addEventListener("offline", updateRefreshButtonsOnlineState);
  updateRefreshButtonsOnlineState();
  resumeOfflineSavePolling();
}
