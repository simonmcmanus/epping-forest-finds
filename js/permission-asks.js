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

// The first-run ask or Map setup has ended (answered, declined or dismissed): a beta welcome held by Map setup
// may show, and the card slot is handed on.
function betaWelcomeAfterFirstRun() {
  // The card slot is free again, so the 3D offer that waited for it may take it (it guards its own
  // preconditions). It goes after the beta welcome has decided whether to show, so the two never overlap.
  if (typeof betaWelcomeAfterOnboarding === "function") {
    betaWelcomeAfterOnboarding().catch((error) => console.error(error)).then(() => nativeSigninCardOffer(showMotionPrompt));
  } else {
    showMotionPrompt();
  }
}

// The sheet height the Nearby fit solves against: what it settles at, not what a running height
// transition has reached so far.
function settledNearbySheetHeight() {
  return typeof settledExpandedInspectorRect === "function" && els.inspector ? settledExpandedInspectorRect().height : 0;
}

// The sheet has one height whether or not the first-run card is up (css/map-ui.css), so this is normally
// a no-op; if the settled height does differ (for example the viewport changed meanwhile), fit the rings again for
// its new height as one eased move, as any other change of the room the map has is handled. A map the
// reader has panned, a minimised sheet and a place or screen that owns the camera are left alone.
function refitNearbyIfSheetHeightChanged(heightBefore) {
  if (!els.inspector || state.freePan || els.inspector.classList.contains("minimized")) return;
  if (typeof isOverviewScreenActive !== "function" || !isOverviewScreenActive()) return;
  if (Math.abs(settledNearbySheetHeight() - heightBefore) < 1) return;
  ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS });
}

// The sheet height the map was last framed for, when the first-run card was answered while a position request was
// out and so did not refit at hide. Boot's reveal frames a fix that arrives; when boot's own request ends without one
// (an error or a timeout), boot makes the refit through refitNearbyOwedAfterLocationRequest(). Cleared when a fix
// is applied or a new request starts.
let nearbyRefitOwedFromHeight = null;

function refitNearbyOwedAfterLocationRequest() {
  const heightBefore = nearbyRefitOwedFromHeight;
  nearbyRefitOwedFromHeight = null;
  if (heightBefore !== null) refitNearbyIfSheetHeightChanged(heightBefore);
}

function hideNoticeCard(banner) {
  let finished = false;
  // A location request out when the card is answered frames the map for the grown sheet when it lands (a refusal
  // raises the OK notice, whose own dismissal refits), so a granted fix is one eased move, not two. If it ends
  // without a fix, the refit owed here is made then.
  const sheetHeightWithCard = banner === els.consentBanner ? settledNearbySheetHeight() : null;
  const refitAtHide = sheetHeightWithCard !== null && !locationRequestPending;
  if (banner === els.consentBanner) nearbyRefitOwedFromHeight = locationRequestPending ? sheetHeightWithCard : null;
  let hideTimer = null;
  // replaced: another card is taking the slot right now, so the 3D offer must not be raised in between.
  const finish = ({ replaced = false } = {}) => {
    if (finished) return;
    finished = true;
    if (hideTimer) clearTimeout(hideTimer);
    banner.removeEventListener("transitionend", onTransitionEnd);
    banner.hidden = true;
    banner.classList.remove("fading-out");
    if (refitAtHide) refitNearbyIfSheetHeightChanged(sheetHeightWithCard);
    // Whichever card just left the map (first-run, location invite, an OK notice), the 3D offer that was
    // waiting for the slot may now take it. It guards its own preconditions.
    // The native sign-in card (once per install) has first call on the slot, then the 3D offer.
    if (!replaced && typeof nativeSigninCardOffer === "function") {
      nativeSigninCardOffer(() => { if (typeof showMotionPrompt === "function") showMotionPrompt(); });
    } else if (!replaced && typeof showMotionPrompt === "function") showMotionPrompt();
  };
  const onTransitionEnd = (event) => {
    if (event.target !== banner) return;
    if (event.propertyName !== "opacity") return;
    finish();
  };
  banner.addEventListener("transitionend", onTransitionEnd);
  // A card that replaces this one while it is still fading out finishes the hide at once.
  banner.cancelPendingHide = () => finish({ replaced: true });
  banner.classList.add("fading-out");
  hideTimer = setTimeout(finish, 420);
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
  // Another ask sharing this card (tree alerts) is not answered by a fix.
  if (!banner || banner.hidden || state.farNoticeOpen || banner.dataset.ask) return;
  if (locationInviteTeardown) locationInviteTeardown();
  // Closed at once (no fade): the 3D card is raised straight after and is held back while this shows.
  hideNoticeCard(banner);
  banner.cancelPendingHide();
  showMotionPrompt();
}

// The first-run card's slot: true while a card is in it or held behind the beta welcome, and `then` runs once
// it is free. False when it is free now. `invite` counts the location invite as holding the slot too (not for the
// invite itself), and `over3dOffer` lets the optional 3D offer be replaced rather than waited for.
function whenCardSlotFree(then, { invite = false, over3dOffer = false } = {}) {
  const banner = els.consentBanner;
  const inviteBanner = invite ? els.locationInviteBanner : null;
  const questionUp = () => !banner.hidden && !(over3dOffer && banner.getAttribute("aria-label") === "Turn on 3D view");
  const taken = () => questionUp() || Boolean(inviteBanner && !inviteBanner.hidden)
    || (typeof betaFirstRunCardHeld === "function" && betaFirstRunCardHeld());
  if (!banner || !taken()) return false;
  if (typeof MutationObserver === "function") {
    const observer = new MutationObserver(() => {
      if (taken()) return;
      observer.disconnect();
      then();
    });
    for (const el of [banner, inviteBanner]) if (el) observer.observe(el, { attributes: true, attributeFilter: ["hidden"] });
  }
  return true;
}

function showLocationInviteBanner(message, options = {}) {
  // onAccept, acceptLabel and messageHtml let another of the app's own asks use this card (`ask` names it);
  // without them it is the location invite.
  const { canRequest = true, title = "Get a more custom experience", recordsChoice = true, onClose = null, ask = "", acceptLabel = "Enable location", messageHtml = "", onAccept: acceptAsk = null } = options;
  const banner = els.locationInviteBanner;
  if (!banner) return;
  // The invite to try again waits for the card ahead of it, unless that has been answered for it meanwhile.
  // One that can only explain is dropped instead: the card ahead says why.
  if (canRequest && whenCardSlotFree(() => {
    if (acceptAsk || (!hasRealLocation() && storedLocationChoice() !== "declined")) showLocationInviteBanner(message, options);
  })) return;
  if (els.consentBanner && !els.consentBanner.hidden) return;
  // The first-run card waiting behind the beta welcome asks the same thing.
  if (typeof betaFirstRunCardHeld === "function" && betaFirstRunCardHeld()) return;

  if (els.locationInviteTitle) els.locationInviteTitle.textContent = title;
  if (els.locationInviteMessage) {
    if (messageHtml) els.locationInviteMessage.innerHTML = messageHtml;
    else els.locationInviteMessage.textContent = message;
  }
  banner.dataset.ask = ask;
  banner.setAttribute("aria-label", ask ? title : "Location access");
  if (els.locationInviteButton) {
    els.locationInviteButton.hidden = !canRequest;
    els.locationInviteButton.textContent = acceptLabel;
  }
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
    if (acceptAsk) {
      acceptAsk();
      return;
    }
    rememberLocationChoice("granted");
    locateUser({ initial: false, preserveSelection: true });
  }

  function onDecline() {
    cleanup();
    if (recordsChoice) rememberLocationChoice("declined");
    hideNoticeCard(banner);
    if (onClose) onClose();
    if (canRequest && !acceptAsk) showHighBeachNotice();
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
  delete els.consentBanner?.dataset.question;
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
  banner.classList.remove("fading-out");
  if (els.consentBannerTitle) els.consentBannerTitle.textContent = title;
  if (els.consentBannerText) els.consentBannerText.textContent = text;
  if (els.consentBannerDecline) {
    els.consentBannerDecline.textContent = "OK";
    els.consentBannerDecline.removeAttribute("aria-label");
    els.consentBannerDecline.removeAttribute("title");
    els.consentBannerDecline.addEventListener("click", dismiss);
  }
  if (els.consentBannerAccept) els.consentBannerAccept.hidden = true;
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
let locationRequestRefusal = null; // "denied" | "failed" | null
function explainRefusedLocationRequest({ denied }) {
  locationRequestRefusal = denied ? "denied" : "failed";
  syncSettingsLocationRow();
  // Settings shows the reason in its own row, so the floating card stays out of its way.
  if (state.selected?.type === "settings") return;
  if (denied) {
    showOkNotice({ title: "Location is off", text: `${locationBlockedMessage()} The map stays on High Beach.` });
  } else {
    showOkNotice({ title: "Can't find your location", text: LOCATION_FAILED_MESSAGE });
  }
  // The answer to the question the reader has just tapped: /places/ shows it too (css/inspector.css).
  if (els.consentBanner) els.consentBanner.dataset.question = "location";
}

// Says what happened after the 3D card's tap, so it never ends in silence: a refusal, or an allowed ask the
// browser sends no motion data for, each get a notice. A working 3D view needs none.
async function answerMotionRequest(request) {
  const since = performance.now();
  await request;
  let noData = false;
  if (state.compassPermission === "granted") {
    if (await motionDataArrives(since)) return;
    noData = true;
  }
  // Another card may have taken the slot while the sensor was checked; it keeps it.
  if (consentCardTeardown) return;
  if (noData) {
    showOkNotice({ title: "3D view isn't available", text: MOTION_NO_DATA_TEXT });
  } else {
    showOkNotice({ title: "3D view is off", text: MOTION_DENIED_TEXT });
  }
}

// The 3D offer would cover the first-load entrance (js/entrance.js), so while one is running it is held back and
// raised once <html data-entrance> says "done", however it ended. The pause lets a tap that finished the entrance end
// before the card can appear under it.
const MOTION_PROMPT_AFTER_ENTRANCE_MS = 400;
let motionPromptHeld = false;
function holdMotionPromptForEntrance() {
  const html = document.documentElement;
  const entrance = html.dataset?.entrance;
  if (!entrance || entrance === "done") return false;
  if (!motionPromptHeld) {
    motionPromptHeld = true;
    const observer = new MutationObserver(() => {
      if (html.dataset.entrance !== "done") return;
      observer.disconnect();
      setTimeout(() => {
        motionPromptHeld = false;
        showMotionPrompt();
      }, MOTION_PROMPT_AFTER_ENTRANCE_MS);
    });
    observer.observe(html, { attributes: true, attributeFilter: ["data-entrance"] });
  }
  return true;
}

// iPhone's motion access (needed for the 3D tilt and the compass) can only be requested from a tap.
// A returning visitor whose location is already allowed never meets the first card's tap, so once a
// real fix exists the same floating card offers one tap that turns 3D on. Nothing is asked by itself.
// The offer does not wait for a real location: a first visit on the High Beach fallback (location not
// answered, declined or still pending) is offered 3D once the map is up and no other card holds the slot.
function showMotionPrompt() {
  const banner = els.consentBanner;
  if (!banner || !banner.hidden) return;
  // Someone who scanned a trail sign is not offered the 3D view on that visit (js/walk-screen.js).
  if (typeof signArrivalActive === "function" && signArrivalActive()) return;
  if (holdMotionPromptForEntrance()) return;
  if (!compassPermissionCanBeRequested() || state.compassPermission !== "unknown") return;
  if (compassRequestInFlight) return;
  // Someone who switched the Settings "3D view" off is not offered it again.
  if (!map3dPreferenceOn()) return;
  try { if (localStorage.getItem(MOTION_CHOICE_KEY) === "declined") return; } catch {}
  if (els.locationInviteBanner && !els.locationInviteBanner.hidden) return;
  // The beta welcome is a modal, and the sign-in failed notice would cover the card: the 3D offer waits until they have
  // closed (they call back here).
  if (typeof betaCardsHeld === "function" && betaCardsHeld()) return;
  // Nor does it cover an open train or bus panel: that calls back here as it closes (js/places-map.js).
  if (window.Transit?.isOpen()) return;

  tearDownConsentCard();
  consentCardTeardown = () => {
    els.consentBannerAccept?.removeEventListener("click", onAccept);
    els.consentBannerDecline?.removeEventListener("click", onDecline);
  };
  function onAccept() {
    tearDownConsentCard();
    hideNoticeCard(banner);
    // Called straight from the tap so the system prompt is allowed.
    answerMotionRequest(requestCompassPermissionIfNeeded({ fromGesture: true }));
  }
  function onDecline() {
    tearDownConsentCard();
    try { localStorage.setItem(MOTION_CHOICE_KEY, "declined"); } catch {}
    hideNoticeCard(banner);
  }

  banner.setAttribute("aria-label", "Turn on 3D view");
  banner.classList.remove("fading-out");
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
  banner.classList.remove("fading-out");
  banner.hidden = false;
}

// Takes the 3D offer off screen without recording an answer, for a sign arrival or a train or bus panel that found it
// already up.
function dismissMotionPrompt() {
  const banner = els.consentBanner;
  if (!banner || banner.hidden || els.consentBannerAccept?.textContent !== "Turn on 3D view" || els.consentBannerAccept.hidden) return;
  tearDownConsentCard();
  hideNoticeCard(banner);
  banner.cancelPendingHide();
}

// The first ask for anyone onboarding did not reach -- a first visit, a landing-page arrival, or a
// returning visitor with a question still unanswered. One non-blocking card in the inspector
// chrome (#consentBanner, app.html, css/loading.css) leaves the map fully usable underneath. On a
// first visit its single explicit action covers location and usage analytics, and the card then closes. Landing-page arrivals use the same combined action
// whenever both choices are still unanswered. On iOS the compass is asked from the same location
// tap (locateUser), because only a user gesture can ask for it.
function showConsentBanner({ askLocation = false, askAnalytics = false, offerOnboarding = false, locationBlocked = false } = {}) {
  const banner = els.consentBanner;
  if (!banner) return false;
  if (!askLocation && !askAnalytics) {
    // A first visit with nothing left to ask has no card: the one-time nudge counts as met, and a welcome held
    // back for the first run may show.
    if (offerOnboarding) {
      try { localStorage.setItem("forest-finds-onboarding-v1", "declined"); } catch {}
      betaWelcomeAfterFirstRun();
    }
    return false;
  }
  // A due beta welcome goes first; the card asks when it closes, for whatever is still unanswered then.
  const again = () => showConsentBanner({
    askLocation: askLocation && storedLocationChoice() === null,
    askAnalytics: askAnalytics && analyticsChoice() === "undecided",
    offerOnboarding,
    locationBlocked,
  });
  if (typeof betaWelcomeHoldCard === "function" && betaWelcomeHoldCard(again)) {
    banner.hidden = true;
    return true;
  }
  tearDownConsentCard();
  let stage = askLocation && askAnalytics ? "permissions" : askLocation ? "location" : "analytics";
  function renderPermissionsStage() {
    banner.setAttribute("aria-label", "Location and usage analytics");
    banner.dataset.question = "location";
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
  }

  function renderLocationStage() {
    banner.setAttribute("aria-label", "Location");
    banner.dataset.question = "location";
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
  }

  function renderAnalyticsStage() {
    banner.setAttribute("aria-label", "Usage analytics");
    delete banner.dataset.question;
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
  }

  function cleanup() {
    els.consentBannerAccept?.removeEventListener("click", onAccept);
    els.consentBannerDecline?.removeEventListener("click", onDecline);
  }

  function advance() {
    if (stage === "location" && askAnalytics && analyticsChoice() === "undecided") {
      stage = "analytics";
      renderAnalyticsStage();
      return;
    }
    cleanup();
    hideNoticeCard(banner);
    // A position request still out frames the map when it lands, so the card goes at once (no fade) and the fix is
    // framed for the sheet at its grown height, in one move.
    if (locationRequestPending) banner.cancelPendingHide();
    // A first visit has now met its one-time nudge, so a reload does not show it again (Map setup is reached
    // from Settings), and a welcome held back for the first run may show.
    if (offerOnboarding) {
      try { localStorage.setItem("forest-finds-onboarding-v1", "declined"); } catch {}
      betaWelcomeAfterFirstRun();
    }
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
    }
    advance();
  }

  function onDecline() {
    if (stage === "permissions") {
      rememberLocationChoice("declined");
      if (analyticsChoice() === "undecided") setAnalyticsConsent(false);
    } else if (stage === "location") rememberLocationChoice("declined");
    else if (stage === "analytics") setAnalyticsConsent(false);
    // Refusing location is explained in place rather than passed over: the map carries on around
    // High Beach, and the notice clears itself after a minute. No further card follows it, so the one
    // question is not followed by another; Map setup is reached from Settings.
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
  else renderAnalyticsStage();
  banner.classList.remove("fading-out");
  banner.hidden = false;
  return true;
}
