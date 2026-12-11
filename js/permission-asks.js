// Permission asks: every ask the app makes for the device (location, motion, notifications), moved here from
// app.js unchanged. Loaded before app.js, which boots the app.

// --- Permission asks -----------------------------------------------------------------------
// Every ask follows the same rules (spec.md "Permissions and consent"): the app asks in its own
// words first, and a system dialog only ever follows a tap on that ask; a "not now" is remembered,
// so no later launch puts a system prompt in front of someone who already refused. The first-visit
// card uses one explicit fast path for location and usage analytics; Settings remains the way to
// review or withdraw either choice later.

// "granted" (asked for location in the app), "declined" (said not now in the app, or refused the
// system dialog), or null (never asked).
function storedLocationChoice() {
  try {
    const stored = localStorage.getItem(LOCATION_CHOICE_KEY);
    if (stored === "granted" || stored === "declined") return stored;
    // Before the choice had a key of its own, the old bundled "Enable location" tap recorded
    // usage consent and nothing else -- read that as having asked for location.
    if (localStorage.getItem("ff-track-v1") === "1") return "granted";
  } catch {}
  return null;
}

function rememberLocationChoice(choice) {
  try { localStorage.setItem(LOCATION_CHOICE_KEY, choice); } catch {}
}

// Whether boot may request a position on its own. Only when that cannot put an unexplained system
// prompt on screen: the permission is already granted (it answers silently), or this person asked
// for location in the app before, so a browser that re-asks every session is answering their own
// request. A permission state of "unknown" counts as a prompt.
function bootMayRequestLocation(permission, choice) {
  if (permission === "granted") return true;
  if (permission === "denied") return false;
  return choice === "granted";
}

function locationInviteMessage() {
  const fallbackWalk = formatWalkingRadius(state.walkingDistanceMinutes);
  return `You're viewing finds within a ${fallbackWalk} walk of High Beach. Share your location for a more custom experience — centred on you, with real distances.`;
}

// Shown in place of an "Enable location" button that could not work: the permission is refused at
// the browser or OS level, where a request fails without ever asking.
function locationBlockedMessage() {
  return Native.isNative
    ? "Location is turned off for Epping Forest Finds. Turn it on in your phone's Settings to centre the map on you."
    : "Location is blocked for this site. Allow it in your browser's site settings to centre the map on you.";
}

// Boot reached here with no real GPS fix -- denied, timed out, unsupported, or skipped in
// onboarding. Every page, including a /nearby/<slug> landing page, gets a usable map straight
// away by standing in at DEFAULT_LOCATION (High Beach), with the same walking-radius-circle
// reveal a real fix gets (revealMapCenteredOnUser) -- a landing page already defaults its radius
// to 30 minutes (LANDING_PAGE_WALKING_DISTANCE_MINUTES, applyRadiusFromQuery), so this just gives
// it an origin to actually measure that radius from instead of listing the whole category
// unsorted. A dismissible, non-blocking invite (offerLocationInvite) nudges toward a real fix for
// the exact same view centred on the user -- skipped when this boot already asked (onboarding's
// own location step, or showConsentBanner's location stage) or this person said not now before.
//
// hasRealLocation() guards applyDefaultLocation() because this path and a real fix can
// genuinely race: showConsentBanner()'s own tap fires locateUser() independently of boot(), and
// the non-blocking loading bar no longer holds up clicks on that banner, so a fast tap can land a
// real fix before boot() reaches this fallback. Without the guard, that real fix was overwritten
// back to the High Beach stand-in the moment boot() got here.
async function revealNoRealLocation({ locationAlreadyAsked, deferLocationInvite = false, locationBlocked = false }) {
  if (!hasRealLocation()) applyDefaultLocation();

  if (!findLandingSlug() && !communityScreenOpen()) selectOverview();
  // A static index's arrows point north until there is a bearing to rotate them by -- the default
  // origin applyDefaultLocation() just set. Only the arrows change; the list itself stays as drawn.
  if (_staticNearbyIndex) updateOverviewDirectionArrows();
  draw();
  if (!communityScreenOpen() && !readerLeftLaunchScreen) applySelectionFromHash();
  await revealMapCenteredOnUser();

  if (locationAlreadyAsked || deferLocationInvite) return;
  offerLocationInvite({ blocked: locationBlocked });
}

// Titles of the invite card when it can only explain. Kept as constants so the copy is easy to change.
const LOCATION_UNSUPPORTED_TITLE = "Location isn't available";
const LOCATION_BLOCKED_TITLE = "Location is off";
// Declines are remembered; the card says where to change them (the cards read "Not now").
const DECLINE_CHANGE_NOTE = "You can change this in Settings.";

function offerLocationInvite({ blocked = false } = {}) {
  if (!Native.geolocation) {
    const fallbackWalk = formatWalkingRadius(state.walkingDistanceMinutes);
    showLocationInviteBanner(`This browser does not support location access, so you're viewing finds within a ${fallbackWalk} walk of High Beach instead.`, { canRequest: false, title: LOCATION_UNSUPPORTED_TITLE });
  } else if (blocked) {
    showLocationInviteBanner(locationBlockedMessage(), { canRequest: false, title: LOCATION_BLOCKED_TITLE });
  } else {
    showLocationInviteBanner(locationInviteMessage(), { canRequest: true });
  }
}

// The permission prompts float over the map as their own layer. Inside the inspector they pushed
// the Nearby list down (the list is a scrolling panel) and, on phones, the transformed sheet would
// trap a fixed child. Boot moves them to <body> once, so they stay put whatever the panel shows.
function floatConsentPrompts() {
  for (const el of [els.consentBanner, els.locationInviteBanner]) {
    if (el && el.parentElement !== document.body) document.body.appendChild(el);
  }
}

// The first-run ask has ended (answered, declined or dismissed): a beta welcome held back until now may show.
function betaWelcomeAfterFirstRun() {
  // The card slot is free again, so the 3D offer that waited for it may take it (it guards its own
  // preconditions). It goes after the beta welcome has decided whether to show, so the two never overlap.
  if (typeof betaWelcomeAfterOnboarding === "function") {
    betaWelcomeAfterOnboarding().catch((error) => console.error(error)).then(() => showMotionPrompt());
  } else {
    showMotionPrompt();
  }
}

// The sheet height the Nearby fit solves against: what it settles at, not what a running height
// transition has reached so far.
function settledNearbySheetHeight() {
  return typeof settledExpandedInspectorRect === "function" && els.inspector ? settledExpandedInspectorRect().height : 0;
}

// While the first-run card (or its OK notice) is up, the Nearby sheet on a phone is shorter
// (css/map-ui.css), and the rings were fitted to that. Once the sheet has grown back, fit them again for
// its new height as one eased move, as any other change of the room the map has is handled. A map the
// reader has panned, a minimised sheet and a place or screen that owns the camera are left alone.
function refitNearbyIfSheetHeightChanged(heightBefore) {
  if (!els.inspector || state.freePan || els.inspector.classList.contains("minimized")) return;
  if (typeof isOverviewScreenActive !== "function" || !isOverviewScreenActive()) return;
  if (Math.abs(settledNearbySheetHeight() - heightBefore) < 1) return;
  ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS });
}

function hideNoticeCard(banner, { collapse = false } = {}) {
  let finished = false;
  // Only the floating first-run card shortens the sheet, and only while it is not the small map-setup hint.
  const sheetHeightWithCard = banner === els.consentBanner && !banner.classList.contains("onboarding-invite")
    ? settledNearbySheetHeight()
    : null;
  let hideTimer = null;
  let collapseTimer = null;
  // replaced: another card is taking the slot right now, so the 3D offer must not be raised in between.
  const finish = ({ replaced = false } = {}) => {
    if (finished) return;
    finished = true;
    if (hideTimer) clearTimeout(hideTimer);
    if (collapseTimer) clearTimeout(collapseTimer);
    banner.removeEventListener("transitionend", onTransitionEnd);
    banner.hidden = true;
    banner.classList.remove("fading-out", "onboarding-collapsing", "onboarding-collapsed");
    banner.style.removeProperty("--consent-banner-height");
    if (sheetHeightWithCard !== null) {
      // A location request still out frames the map for the grown sheet when it lands; only a refusal
      // refits (explainRefusedLocationRequest), so a granted fix is one eased move, not two.
      if (locationRequestPending) pendingSheetHeightWithCard = sheetHeightWithCard;
      else refitNearbyIfSheetHeightChanged(sheetHeightWithCard);
    }
    // Whichever card just left the map (first-run, location invite, an OK notice), the 3D offer that was
    // waiting for the slot may now take it. It guards its own preconditions.
    if (!replaced && typeof showMotionPrompt === "function") showMotionPrompt();
  };
  const onTransitionEnd = (event) => {
    if (event.target !== banner) return;
    if (collapse && event.propertyName !== "max-height") return;
    if (!collapse && event.propertyName !== "opacity") return;
    finish();
  };
  banner.addEventListener("transitionend", onTransitionEnd);
  // A card that replaces this one while it is still fading out finishes the hide at once.
  banner.cancelPendingHide = () => finish({ replaced: true });
  if (collapse) {
    banner.classList.add("onboarding-collapsing");
    banner.style.setProperty("--consent-banner-height", `${banner.getBoundingClientRect().height}px`);
    void banner.offsetWidth;
    const reducedMotion = prefersReducedMotion();
    // Fade out first (opacity 0.32s in css/loading.css), pause 100ms, then shrink the space.
    const collapseDelay = reducedMotion ? 0 : 420;
    collapseTimer = setTimeout(() => banner.classList.add("onboarding-collapsed"), collapseDelay);
    hideTimer = setTimeout(finish, reducedMotion ? 160 : collapseDelay + 820);
  }
  banner.classList.add("fading-out");
  if (!collapse) hideTimer = setTimeout(finish, 420);
}

// Non-blocking "get a more custom experience" nudge shown after revealNoRealLocation() -- the
// map and Nearby list behind it are already usable, so this never covers the whole screen. Same
// floating treatment as showConsentBanner()'s own card, and never at the same time as it. With canRequest false (location blocked or unsupported)
// it explains instead of offering a button that could not work.
let locationInviteTeardown = null;

// A real fix that arrives on its own (the live watch after a failed first request) answers the retry
// invite, so it must not stay up asking for what the visitor already has. The far-from-forest notice
// is about the fix itself and is left to its own rules.
function dismissLocationInviteForRealFix() {
  const banner = els.locationInviteBanner;
  if (!banner || banner.hidden || state.farNoticeOpen) return;
  if (locationInviteTeardown) locationInviteTeardown();
  // Closed at once (no fade): the 3D card is raised straight after and is held back while this shows.
  hideNoticeCard(banner);
  banner.cancelPendingHide();
  showMotionPrompt();
}

function showLocationInviteBanner(message, { canRequest = true, title = "Get a more custom experience", recordsChoice = true, onClose = null } = {}) {
  const banner = els.locationInviteBanner;
  if (!banner) return;
  if (els.consentBanner && !els.consentBanner.hidden) return;

  if (els.locationInviteTitle) els.locationInviteTitle.textContent = title;
  if (els.locationInviteMessage) els.locationInviteMessage.textContent = message;
  if (els.locationInviteButton) els.locationInviteButton.hidden = !canRequest;
  if (els.locationInviteDismiss) els.locationInviteDismiss.textContent = canRequest ? "Not now" : "OK";

  if (locationInviteTeardown) locationInviteTeardown();
  function cleanup() {
    els.locationInviteButton?.removeEventListener("click", onAccept);
    els.locationInviteDismiss?.removeEventListener("click", onDecline);
    if (locationInviteTeardown === cleanup) locationInviteTeardown = null;
  }
  locationInviteTeardown = cleanup;

  function onAccept() {
    cleanup();
    hideNoticeCard(banner);
    rememberLocationChoice("granted");
    locateUser({ initial: false, preserveSelection: true });
  }

  function onDecline() {
    cleanup();
    if (recordsChoice) rememberLocationChoice("declined");
    hideNoticeCard(banner);
    if (onClose) onClose();
    if (canRequest) showHighBeachNotice();
  }

  els.locationInviteButton?.addEventListener("click", onAccept);
  els.locationInviteDismiss?.addEventListener("click", onDecline);

  banner.classList.remove("fading-out");
  banner.hidden = false;
}

// How long the "location is off" notice stays up after "Not now" before it clears on its own.
const HIGH_BEACH_NOTICE_MS = 60_000;

// Removes whichever card currently owns the floating #consentBanner: its timer and its button
// handlers. Every card calls this before it takes the banner, so a stale timer cannot hide a newer
// card and a stale "OK" cannot answer a question that is no longer on screen.
let consentCardTeardown = null;
function tearDownConsentCard() {
  pendingSheetHeightWithCard = null;
  const teardown = consentCardTeardown;
  consentCardTeardown = null;
  if (teardown) teardown();
}

// The OK-only card a location answer leaves behind: a title, the reason, and one button. It takes
// over the floating #consentBanner, so any card still on screen is torn down first. autoDismissMs
// clears it by itself; 0 keeps it until OK is tapped.
function showOkNotice({ title, text, autoDismissMs = 0 }) {
  const banner = els.consentBanner;
  if (!banner) return;
  tearDownConsentCard();
  if (typeof banner.cancelPendingHide === "function") banner.cancelPendingHide();
  let timer = null;
  const dismiss = () => {
    tearDownConsentCard();
    hideNoticeCard(banner);
  };
  consentCardTeardown = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    els.consentBannerDecline?.removeEventListener("click", dismiss);
  };
  banner.setAttribute("aria-label", title);
  banner.classList.remove("onboarding-invite", "onboarding-attention", "fading-out");
  if (els.consentBannerTitle) els.consentBannerTitle.textContent = title;
  if (els.consentBannerText) els.consentBannerText.textContent = text;
  if (els.consentBannerDecline) {
    els.consentBannerDecline.textContent = "OK";
    els.consentBannerDecline.removeAttribute("aria-label");
    els.consentBannerDecline.removeAttribute("title");
    els.consentBannerDecline.addEventListener("click", dismiss);
  }
  if (els.consentBannerAccept) els.consentBannerAccept.hidden = true;
  if (els.consentBannerMapSetupArrow) els.consentBannerMapSetupArrow.hidden = true;
  banner.hidden = false;
  if (autoDismissMs > 0) timer = setTimeout(dismiss, autoDismissMs);
}

// Said in the same floating card once location is refused: the map is set to High Beach, the same
// stand-in a failed request gets. It has one button and clears itself after a minute.
function showHighBeachNotice() {
  showOkNotice({
    title: "Location is off",
    text: "We'll set your location as High Beach, so you can still browse finds around the forest. Turn location on any time in Settings.",
    autoDismissMs: HIGH_BEACH_NOTICE_MS,
  });
}

// An explicit "Use my location" or "Enable location" that did not get a fix says so, rather than
// moving on as if nothing happened. A refusal also hides the request button in Settings
// (syncSettingsLocationRow), since asking again cannot succeed while the permission reads as denied.
const LOCATION_FAILED_MESSAGE = "We couldn't get your location just now. The map stays on High Beach.";
const MAP_SETUP_HINT_TEXT = "Tap the layers button below to pick what shows on the map and in Nearby.";
function isMapSetupCardShowing() {
  const card = els.consentBanner;
  return Boolean(card && !card.hidden && card.classList.contains("onboarding-invite") && els.consentBannerText);
}
let locationRequestRefusal = null; // "denied" | "failed" | null
// The sheet height while the first-run card was still asking, kept when the card moved on to the map-setup
// hint with a location request outstanding: a refusal then refits for the grown sheet.
let pendingSheetHeightWithCard = null;
function clearPendingSheetHeightWithCard() {
  pendingSheetHeightWithCard = null;
}
function explainRefusedLocationRequest({ denied }) {
  const heightWithCard = pendingSheetHeightWithCard;
  pendingSheetHeightWithCard = null;
  locationRequestRefusal = denied ? "denied" : "failed";
  syncSettingsLocationRow();
  // Settings shows the reason in its own row, so the floating card stays out of its way.
  if (state.selected?.type === "settings") return;
  // First-run: the map-setup card is already up (the answer to the location ask moved on to it), and
  // a refusal must not replace it with an OK card. The reason goes into that card, which still points
  // at the layers button.
  if (isMapSetupCardShowing()) {
    const reason = denied ? `${locationBlockedMessage()} The map stays on High Beach.` : LOCATION_FAILED_MESSAGE;
    els.consentBannerText.textContent = `${reason} ${MAP_SETUP_HINT_TEXT}`;
    if (heightWithCard !== null) refitNearbyIfSheetHeightChanged(heightWithCard);
    return;
  }
  if (denied) {
    showOkNotice({ title: "Location is off", text: `${locationBlockedMessage()} The map stays on High Beach.` });
  } else {
    showOkNotice({ title: "Can't find your location", text: LOCATION_FAILED_MESSAGE });
  }
}

// iPhone's motion access (needed for the 3D tilt and the compass) can only be requested from a tap.
// A returning visitor whose location is already allowed never meets the first card's tap, so once a
// real fix exists the same floating card offers one tap that turns 3D on. Nothing is asked by itself.
// The offer does not wait for a real location: a first visit on the High Beach fallback (location not
// answered, declined or still pending) is offered 3D once the map is up and no other card holds the slot.
function showMotionPrompt() {
  const banner = els.consentBanner;
  if (!banner || !banner.hidden) return;
  if (!compassPermissionCanBeRequested() || state.compassPermission !== "unknown") return;
  if (compassRequestInFlight) return;
  try { if (localStorage.getItem(MOTION_CHOICE_KEY) === "declined") return; } catch {}
  if (els.locationInviteBanner && !els.locationInviteBanner.hidden) return;
  // The beta welcome is a modal: the 3D offer waits until it has been shown and closed (its teardown calls back here).
  if (typeof betaWelcomeBlocksCards === "function" && betaWelcomeBlocksCards()) return;

  tearDownConsentCard();
  consentCardTeardown = () => {
    els.consentBannerAccept?.removeEventListener("click", onAccept);
    els.consentBannerDecline?.removeEventListener("click", onDecline);
  };
  function onAccept() {
    tearDownConsentCard();
    hideNoticeCard(banner);
    // Called straight from the tap so the system prompt is allowed.
    requestCompassPermissionIfNeeded({ fromGesture: true });
  }
  function onDecline() {
    tearDownConsentCard();
    try { localStorage.setItem(MOTION_CHOICE_KEY, "declined"); } catch {}
    hideNoticeCard(banner);
  }

  banner.setAttribute("aria-label", "Turn on 3D view");
  banner.classList.remove("onboarding-invite", "onboarding-attention", "fading-out");
  if (els.consentBannerTitle) els.consentBannerTitle.textContent = "Turn on the 3D view";
  if (els.consentBannerText) {
    els.consentBannerText.textContent = "Tilt your phone up to see the forest in 3D. Your phone will ask once for motion access.";
  }
  if (els.consentBannerAccept) {
    els.consentBannerAccept.textContent = "Turn on 3D view";
    els.consentBannerAccept.hidden = false;
    els.consentBannerAccept.addEventListener("click", onAccept);
  }
  if (els.consentBannerDecline) {
    els.consentBannerDecline.textContent = "Not now";
    els.consentBannerDecline.removeAttribute("aria-label");
    els.consentBannerDecline.removeAttribute("title");
    els.consentBannerDecline.addEventListener("click", onDecline);
  }
  if (els.consentBannerMapSetupArrow) els.consentBannerMapSetupArrow.hidden = true;
  banner.classList.remove("fading-out");
  banner.hidden = false;
}

// The first ask for anyone onboarding did not reach -- a first visit, a landing-page arrival, or a
// returning visitor with a question still unanswered. One non-blocking card in the inspector
// chrome (#consentBanner, app.html, css/loading.css) leaves the map fully usable underneath. On a
// first visit its single explicit action covers location and usage analytics, then offers the
// optional guided map setup in the same slot. Landing-page arrivals use the same combined action
// whenever both choices are still unanswered. On iOS the compass is asked from the same location
// tap (locateUser), because only a user gesture can ask for it.
function showConsentBanner({ askLocation = false, askAnalytics = false, offerOnboarding = false, locationBlocked = false } = {}) {
  const banner = els.consentBanner;
  if (!banner || (!askLocation && !askAnalytics && !offerOnboarding)) return false;
  tearDownConsentCard();
  pendingSheetHeightWithCard = null;
  let stage = askLocation && askAnalytics ? "permissions" : askLocation ? "location" : askAnalytics ? "analytics" : "onboarding";
  let onboardingAttentionTimer = null;
  let onboardingAttentionFallbackTimer = null;
  let onboardingAttentionEndHandler = null;

  function clearOnboardingAttention() {
    if (onboardingAttentionTimer !== null) {
      clearTimeout(onboardingAttentionTimer);
      onboardingAttentionTimer = null;
    }
    if (onboardingAttentionFallbackTimer !== null) {
      clearTimeout(onboardingAttentionFallbackTimer);
      onboardingAttentionFallbackTimer = null;
    }
    if (onboardingAttentionEndHandler) {
      banner.removeEventListener("animationend", onboardingAttentionEndHandler);
      onboardingAttentionEndHandler = null;
    }
    banner.classList.remove("onboarding-attention");
  }

  function renderPermissionsStage() {
    banner.setAttribute("aria-label", "Location and usage analytics");
    banner.classList.remove("onboarding-invite");
    els.filterToggle?.classList.remove("filter-toggle-guidance");
    if (els.consentBannerTitle) els.consentBannerTitle.textContent = "Allow location & cookies";
    if (els.consentBannerText) {
      const motionClause = compassPermissionCanBeRequested() && state.compassPermission === "unknown"
        ? " iPhone also asks for motion access (compass)."
        : "";
      els.consentBannerText.innerHTML = `Until you answer, the map and distances are measured from High Beach, not from you. Enabling centres the map on you and shares anonymous usage data (cookies).${motionClause} ${DECLINE_CHANGE_NOTE} <a href="/terms.html" target="_blank" rel="noopener">Privacy Policy</a>`;
    }
    if (els.consentBannerDecline) {
      els.consentBannerDecline.textContent = "Not now";
      els.consentBannerDecline.removeAttribute("aria-label");
      els.consentBannerDecline.removeAttribute("title");
    }
    if (els.consentBannerAccept) els.consentBannerAccept.textContent = "Enable location & cookies";
    if (els.consentBannerAccept) els.consentBannerAccept.hidden = false;
    if (els.consentBannerMapSetupArrow) els.consentBannerMapSetupArrow.hidden = true;
  }

  function renderLocationStage() {
    banner.setAttribute("aria-label", "Location");
    banner.classList.remove("onboarding-invite");
    els.filterToggle?.classList.remove("filter-toggle-guidance");
    if (els.consentBannerTitle) els.consentBannerTitle.textContent = "See what's near you";
    // Generated landing pages replace the shell's default paragraph with a lead that names the
    // category or place. Keep that useful server-rendered copy when the live page only needs the
    // location question; the first-run combined card supplies its own copy below.
    const pageSpecificCopy = els.consentBannerText
      && /^Enable location to get walking directions/.test(els.consentBannerText.textContent || "");
    if (els.consentBannerText && pageSpecificCopy && !els.consentBannerText.textContent.includes(DECLINE_CHANGE_NOTE)) {
      const link = els.consentBannerText.querySelector("a");
      const note = document.createTextNode(`${DECLINE_CHANGE_NOTE} `);
      if (link) link.before(note); else els.consentBannerText.append(` ${DECLINE_CHANGE_NOTE}`);
    }
    if (els.consentBannerText && !pageSpecificCopy) {
      els.consentBannerText.innerHTML = `Enable location to centre the map on you and see real walking distances. ${DECLINE_CHANGE_NOTE} <a href="/terms.html" target="_blank" rel="noopener">Privacy Policy</a>`;
    }
    if (els.consentBannerDecline) {
      els.consentBannerDecline.textContent = "Not now";
      els.consentBannerDecline.removeAttribute("aria-label");
      els.consentBannerDecline.removeAttribute("title");
    }
    if (els.consentBannerAccept) els.consentBannerAccept.textContent = "Enable location";
    if (els.consentBannerAccept) els.consentBannerAccept.hidden = false;
    if (els.consentBannerMapSetupArrow) els.consentBannerMapSetupArrow.hidden = true;
  }

  function renderAnalyticsStage() {
    banner.setAttribute("aria-label", "Usage analytics");
    banner.classList.remove("onboarding-invite");
    els.filterToggle?.classList.remove("filter-toggle-guidance");
    if (els.consentBannerTitle) els.consentBannerTitle.textContent = "Help improve the map?";
    if (els.consentBannerText) {
      // Location is refused below the app, so this card is the only one on screen: it also says why the
      // map is on High Beach and where to change that, in the same words the other blocked notices use.
      const blockedClause = locationBlocked ? `${locationBlockedMessage()} Until then the map is on High Beach. ` : "";
      els.consentBannerText.innerHTML = `${escapeHtml(blockedClause)}Share anonymous usage data — which screens you use and where you are while the app is open — and allow Google Analytics cookies. It is never sold or used for advertising. <a href="/terms.html" target="_blank" rel="noopener">Privacy Policy</a>`;
    }
    if (els.consentBannerDecline) {
      els.consentBannerDecline.textContent = "No thanks";
      els.consentBannerDecline.removeAttribute("aria-label");
      els.consentBannerDecline.removeAttribute("title");
    }
    if (els.consentBannerAccept) els.consentBannerAccept.textContent = "Share usage data";
    if (els.consentBannerAccept) els.consentBannerAccept.hidden = false;
    if (els.consentBannerMapSetupArrow) els.consentBannerMapSetupArrow.hidden = true;
  }

  function renderOnboardingStage() {
    banner.setAttribute("aria-label", "Map setup");
    banner.classList.add("onboarding-invite");
    els.filterToggle?.classList.add("filter-toggle-guidance");
    // The invitation itself counts as the one-time first-run nudge. Its explicit close and the
    // automatic fade use the same value, so a reload cannot show the notice again.
    try { localStorage.setItem("forest-finds-onboarding-v1", "declined"); } catch {}
    if (els.consentBannerTitle) els.consentBannerTitle.textContent = "Choose what you see";
    if (els.consentBannerText) {
      els.consentBannerText.innerHTML = MAP_SETUP_HINT_TEXT;
    }
    if (els.consentBannerDecline) {
      els.consentBannerDecline.textContent = "×";
      els.consentBannerDecline.setAttribute("aria-label", "Dismiss map setup hint");
      els.consentBannerDecline.title = "Dismiss map setup hint";
    }
    if (els.consentBannerAccept) els.consentBannerAccept.hidden = true;
    if (els.consentBannerMapSetupArrow) els.consentBannerMapSetupArrow.hidden = false;
    clearOnboardingAttention();
    onboardingAttentionTimer = setTimeout(() => {
      onboardingAttentionTimer = null;
      if (stage !== "onboarding" || banner.hidden) return;
      banner.classList.add("onboarding-attention");
      const finishAttention = () => {
        clearOnboardingAttention();
        if (typeof pulseFilterSetupButton === "function") pulseFilterSetupButton();
        cleanup();
        hideNoticeCard(banner, { collapse: true });
        betaWelcomeAfterFirstRun(); // the invite has ended on its own, so a held-back welcome may show
      };
      onboardingAttentionEndHandler = finishAttention;
      banner.addEventListener("animationend", finishAttention, { once: true });
      onboardingAttentionFallbackTimer = setTimeout(finishAttention, 900);
    }, 20_000);
  }

  function cleanup() {
    clearOnboardingAttention();
    els.filterToggle?.classList.remove("filter-toggle-guidance");
    els.consentBannerAccept?.removeEventListener("click", onAccept);
    els.consentBannerDecline?.removeEventListener("click", onDecline);
  }

  function advance() {
    if (offerOnboarding && (stage === "permissions" || stage === "location" || stage === "analytics")
      && !state.searchScreenOpen) {
      const sheetHeightWithCard = settledNearbySheetHeight();
      stage = "onboarding";
      renderOnboardingStage();
      // The small map-setup hint lets the sheet grow. A location request still out will recentre the map
      // for the grown sheet when it lands, and a refusal refits (explainRefusedLocationRequest).
      if (!locationRequestPending) refitNearbyIfSheetHeightChanged(sheetHeightWithCard);
      else pendingSheetHeightWithCard = sheetHeightWithCard;
      return;
    }
    if (stage === "location" && askAnalytics && analyticsChoice() === "undecided") {
      stage = "analytics";
      renderAnalyticsStage();
      return;
    }
    cleanup();
    hideNoticeCard(banner);
  }

  function onAccept() {
    if (stage === "permissions") {
      rememberLocationChoice("granted");
      if (analyticsChoice() === "undecided") setAnalyticsConsent(true);
      locateUser({ initial: false, preserveSelection: true });
    } else if (stage === "location") {
      rememberLocationChoice("granted");
      locateUser({ initial: false, preserveSelection: true });
    } else if (stage === "analytics") {
      setAnalyticsConsent(true);
    } else {
      cleanup();
      banner.classList.remove("fading-out");
      banner.hidden = true;
      showOnboarding().then((onboardResult) => {
        state.overviewFilters = sanitizeOverviewFilters(onboardResult.filters);
        saveFilterState();
        updateFilterUi();
        if (isOverviewScreenActive()) selectOverview();
        requestDraw();
      });
      return;
    }
    advance();
  }

  function onDecline() {
    if (stage === "permissions") {
      rememberLocationChoice("declined");
      if (analyticsChoice() === "undecided") setAnalyticsConsent(false);
    } else if (stage === "location") rememberLocationChoice("declined");
    else if (stage === "analytics") setAnalyticsConsent(false);
    else {
      cleanup();
      banner.classList.remove("fading-out");
      banner.hidden = true;
      try { localStorage.setItem("forest-finds-onboarding-v1", "declined"); } catch {}
      betaWelcomeAfterFirstRun();
      return;
    }
    // Refusing location is explained in place rather than passed over: the map carries on around
    // High Beach, and the notice clears itself after a minute. Guided setup is not offered after
    // it, so the one question is not followed by another card; Map setup stays on the toolbar.
    if (stage === "permissions" || stage === "location") {
      cleanup();
      if (offerOnboarding) {
        try { localStorage.setItem("forest-finds-onboarding-v1", "declined"); } catch {}
        betaWelcomeAfterFirstRun();
      }
      showHighBeachNotice();
      return;
    }
    advance();
  }

  els.consentBannerAccept?.addEventListener("click", onAccept);
  els.consentBannerDecline?.addEventListener("click", onDecline);
  consentCardTeardown = cleanup;

  if (stage === "permissions") renderPermissionsStage();
  else if (stage === "location") renderLocationStage();
  else if (stage === "analytics") renderAnalyticsStage();
  else renderOnboardingStage();
  banner.classList.remove("fading-out");
  // Revealing the card shortens the phone sheet (css/map-ui.css). On boot that must land at once under
  // the server-rendered list rather than animate as a jump, so the sheet's height transition is
  // suspended until the frame after the reveal.
  if (banner.hidden) {
    document.body.classList.add("consent-card-revealing");
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("consent-card-revealing")));
  }
  banner.hidden = false;
  return true;
}
