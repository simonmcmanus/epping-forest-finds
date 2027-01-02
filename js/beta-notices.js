// Epping Forest Finds — beta hand-off notices: two small, app-level messages that arrive from a page
// outside the app.
//
//  1. "You're in the beta": shown once after /beta/<code> redeems an invite. beta.html leaves
//     localStorage "ff-beta-welcome-v1" = "pending" (and "ff-beta-name-v1" when it has a name) just before it
//     sends the person to /nearby; the next boot shows the welcome and sets the key to "shown", so it never
//     comes back. It is the first part of the first-visit card (#consentBanner, js/permission-asks.js): one
//     card, not a dialog, that also says usage data is on when that has not been said yet.
//  2. "Sign-in didn't work": /api/auth/callback sets the short-lived cookie ff_signin_result=failed and
//     redirects back to the screen the person was on; the app reads and clears it on boot and says so.
//
// A third, native-app-only card (the first-launch sign-in invitation) lives at the end of this file: see below.
// A classic script loaded before js/app.js (see app.html). Declarations only: nothing runs until
// app.js boot() calls betaNoticesBoot(). See spec/spec-community.md "Beta hand-off notices".

const BETA_WELCOME_KEY = "ff-beta-welcome-v1";
const BETA_NAME_KEY = "ff-beta-name-v1";
const BETA_NAME_MAX = 30;
// Both waits are bounded: the first-visit card is held for the welcome, so the welcome must never hang.
const BETA_WELCOME_MAP_WAIT_MS = 2500;
// Just longer than the feature request's own 6 s timeout: giving up sooner would leave Community out of the welcome
// on a slow signal. Counted from the start, alongside the map wait, not after it.
const BETA_WELCOME_FEATURES_WAIT_MS = 6500;
// "Find my nearest tree": how often it looks. It waits for a fix as long as a location request does
// (LOCATION_REQUEST_ABANDON_MS, js/app.js).
const BETA_TREE_POLL_MS = 200;
const SIGNIN_FAILED_COPY = "Sign-in didn’t work. Please try again.";
let betaMapReady = null;
let betaOnboardingPending = false; // first-run onboarding is still to finish on this page (in memory, never storage)
let betaWelcomeDone = false; // shown (or could not be) on this page, whatever storage accepted
let betaWelcomeUp = false; // the welcome is the card on screen
let betaHeldCard = null; // the first-run card waiting for the welcome to close
let betaTreeWish = null; // "Find my nearest tree", waiting for a position and the trees (in memory only)

function betaWelcomeState() {
  try { return localStorage.getItem(BETA_WELCOME_KEY); } catch { return null; }
}

function betaWelcomeSetState(value) {
  try { localStorage.setItem(BETA_WELCOME_KEY, value); } catch {}
}

// Reads and clears the sign-in outcome cookie at once, so the message shows once whatever happens next.
function takeSigninFailure() {
  try {
    const match = /(?:^|;\s*)ff_signin_result=([a-z]+)/.exec(document.cookie || "");
    if (!match) return false;
    document.cookie = "ff_signin_result=; Path=/; Max-Age=0";
    return match[1] === "failed";
  } catch { return false; }
}

// The path "Try again" returns to: the screen the person landed on, never an off-site address.
// The query and hash are kept so "Try again" lands where the person was; the server decodes the value.
function signinRetryHref() {
  let path = "/nearby";
  try {
    const here = location.pathname || "";
    if (here.startsWith("/") && !here.startsWith("//") && here !== "/" && here !== "/app" && !here.startsWith("/api/")) {
      path = here + (location.search || "") + (location.hash || "");
    }
  } catch {}
  return `/api/auth/login?return=${encodeURIComponent(path)}`;
}

function showSigninFailedNotice() {
  if (document.getElementById("signinFailedNotice")) return;
  const notice = uiEl("div", "beta-notice-toast", { id: "signinFailedNotice", role: "alert" });
  const text = uiEl("p", "beta-notice-toast-text");
  text.textContent = SIGNIN_FAILED_COPY;
  const actions = uiEl("div", "beta-notice-toast-actions");
  const retry = uiEl("a", "button", { id: "signinFailedRetry", href: signinRetryHref() });
  retry.textContent = "Try again";
  const dismiss = uiEl("button", "onboarding-skip-btn", { id: "signinFailedDismiss", type: "button" });
  dismiss.textContent = "Dismiss";
  // A card held back behind the notice (betaWelcomeHoldCard) asks once it has gone.
  const close = () => {
    notice.remove();
    // A badge or rank card that fell due behind the notice is looked for again.
    if (typeof badgeMomentSchedule === "function") badgeMomentSchedule();
    if (betaWelcomeBlocksCards()) return;
    betaWelcomeReleaseCard();
    // The 3D offer waits behind the notice too; it keeps off a slot the released card has taken.
    if (els.consentBanner?.hidden && typeof showMotionPrompt === "function") showMotionPrompt();
  };
  dismiss.addEventListener("click", close);
  notice.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
  actions.append(retry, dismiss);
  notice.append(text, actions);
  document.body.append(notice);
}

// The invite's name, from storage anyone could have written: only a short run of letters and the punctuation
// names use, and nothing that reads as a web address, else nothing. Same rule as cleanGreeting (beta-access.js).
function betaWelcomeName() {
  try {
    const name = String(localStorage.getItem(BETA_NAME_KEY) || "").trim();
    if ([...name].length > BETA_NAME_MAX || !/^[\p{L}\p{M} '’.\-\u2010\u2011]+$/u.test(name) || !/\p{L}/u.test(name) || /\.\p{L}\p{M}*\p{L}/u.test(name) || /\p{Default_Ignorable_Code_Point}/u.test(name)) return "";
    return name;
  } catch { return ""; }
}

// Holds the first-run card back while the welcome is due or up, or while the sign-in failed notice is, which would
// cover it. True when held; `show` runs when they have closed.
function betaWelcomeHoldCard(show) {
  if (!betaCardsHeld()) return false;
  betaHeldCard = show;
  return true;
}

// Whether floating cards must wait: the welcome is due or up, or the sign-in failed notice is.
function betaCardsHeld() {
  return betaWelcomeBlocksCards() || Boolean(document.getElementById("signinFailedNotice"));
}

function betaFirstRunCardHeld() {
  return betaHeldCard !== null;
}

function betaWelcomeReleaseCard() {
  const show = betaHeldCard;
  betaHeldCard = null;
  if (show) show();
}

function showBetaWelcome({ community, name = "" }) {
  const banner = els.consentBanner;
  const accept = els.consentBannerAccept;
  const decline = els.consentBannerDecline;
  if (!banner || betaWelcomeUp) return;
  // The card also says usage data is on, when that has not been said yet.
  const withNotice = usageNoticeDue();
  const title = name ? `You’re in the beta, ${name}` : "You’re in the beta";
  const welcome = community
    ? "Check trees and places, follow walks and earn coins as you explore. Start with the tree closest to you."
    : "Thanks for helping test Epping Forest Finds. New features will turn on for you as they are ready.";
  tearDownConsentCard();
  if (typeof banner.cancelPendingHide === "function") banner.cancelPendingHide();
  els.consentBannerTitle.textContent = title;
  els.consentBannerText.textContent = withNotice ? `${welcome} ${USAGE_NOTICE_TITLE}. ${USAGE_NOTICE_TEXT}` : welcome;
  if (withNotice) els.consentBannerText.insertAdjacentHTML("beforeend", PRIVACY_LINK_HTML);

  const cleanup = () => {
    betaWelcomeUp = false;
    firstCardDismiss = null;
    accept.removeEventListener("click", onFind);
    decline.removeEventListener("click", dismiss);
    banner.removeEventListener("keydown", onKeydown);
  };
  // Closes the card and hands the slot on. `replaced` when something else takes the slot at once.
  function close({ replaced = false } = {}) {
    tearDownConsentCard();
    hideNoticeCard(banner);
    if (replaced) banner.cancelPendingHide();
    if (withNotice) {
      betaHeldCard = null; // the notice waiting behind the welcome has now been said
      markFirstRunSeen();
    }
    betaWelcomeReleaseCard();
  }
  function dismiss() { close(); }
  function onFind() {
    close({ replaced: true });
    betaFindNearestTree();
    // A Nearby entry point like the tab: location is offered here too.
    offerLocationOnNearbyTap();
  }
  function onKeydown(event) {
    if (event.key === "Escape") { event.preventDefault(); close(); }
  }

  accept.textContent = "Find my nearest tree";
  accept.hidden = false;
  accept.addEventListener("click", onFind);
  decline.textContent = "Got it";
  decline.removeAttribute("aria-label");
  decline.removeAttribute("title");
  decline.addEventListener("click", dismiss);
  banner.addEventListener("keydown", onKeydown);
  consentCardTeardown = cleanup;
  firstCardDismiss = () => close({ replaced: true });
  banner.setAttribute("aria-label", title);
  banner.dataset.question = "notice";
  banner.classList.remove("fading-out");
  betaWelcomeUp = true;
  banner.hidden = false;
}

// True while the beta welcome is on screen or still due on this boot, so a floating card holds back.
function betaWelcomeBlocksCards() {
  if (betaWelcomeUp) return true;
  return betaMapReady !== null && !betaWelcomeDone && betaWelcomeState() === "pending";
}

// The first-visit card or Map setup has ended. Called from betaWelcomeAfterFirstRun() in permission-asks.js;
// clears the in-memory first-run flag and shows a welcome that Map setup was holding.
function betaWelcomeAfterOnboarding() {
  betaOnboardingPending = false;
  return betaWelcomeMaybeShow();
}

// Shows the welcome once the map is usable or a short wait is over. If it is not due, or cannot be built, the
// held first-visit card is let go: nobody is left without the notice.
async function betaWelcomeMaybeShow(mapReady = betaMapReady) {
  if (betaMapReady === null) return false; // boot has not started; its own call follows
  const notDue = () => betaWelcomeDone || betaWelcomeState() !== "pending";
  const letGo = () => { if (!betaWelcomeUp) betaWelcomeReleaseCard(); };
  if (notDue()) { letGo(); return false; }
  try {
    const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // Whether Community is on decides the copy and the action: ask, rather than guess. A stored "off" may be from
    // before this device redeemed its invite (beta.html has only just done that), so it is asked again too.
    const features = communityEnabled() ? null
      : Promise.race([communityRefreshFeatures(), after(BETA_WELCOME_FEATURES_WAIT_MS)]);
    await Promise.race([Promise.resolve(mapReady).catch(() => {}), after(BETA_WELCOME_MAP_WAIT_MS)]);
    await features;
    if (notDue()) { letGo(); return false; }
    // Map setup is a dialog of its own: closing it calls back here.
    const setup = document.getElementById("onboardingOverlay");
    if (setup && setup._onboardingActive) return false;
    // So is a location invite the person has already asked for: the welcome follows it.
    const invite = els.locationInviteBanner;
    if (invite && !invite.hidden) {
      new MutationObserver((_records, observer) => {
        if (!invite.hidden) return;
        observer.disconnect();
        betaWelcomeMaybeShow().catch((error) => console.error(error));
      }).observe(invite, { attributes: true, attributeFilter: ["hidden"] });
      return false;
    }
    showBetaWelcome({ community: communityEnabled(), name: betaWelcomeName() });
    betaWelcomeDone = true;
    betaWelcomeSetState("shown");
    try { localStorage.removeItem(BETA_NAME_KEY); } catch {}
    return true;
  } catch (error) {
    console.error(error);
    betaWelcomeDone = true;
    tearDownConsentCard();
    if (els.consentBanner) els.consentBanner.hidden = true;
    betaWelcomeReleaseCard();
    return false;
  }
}

// --- "Find my nearest tree" ----------------------------------------------------------------------------
// The wish lives only in memory. It waits for the location answer, a fix and the trees, then opens the tree as
// a tapped Nearby row would. It is dropped as soon as the person goes anywhere else.

// The person has left the Nearby view they made the wish on.
function betaTreeWishLeft(wish) {
  const setup = document.getElementById("onboardingOverlay");
  return window.location.pathname !== wish.path || window.location.hash !== wish.hash
    || String(state.overviewFilters) !== wish.filters || !isOverviewScreenActive() || Boolean(state.selected) || state.freePan || Boolean(state.nearbyAnchor)
    || Boolean(state.townSlug) || state.townChoosing || Boolean(state.clusterExpanded)
    || Boolean(setup && setup._onboardingActive);
}

// The fix to measure from, or null until it is known not to be far from the forest (a far one drops the wish,
// betaTreeWishTick). That needs the forest outline, unless a tree is close enough to settle it. The outline layer
// always lands, empty if its download failed, and then there is nothing more to wait for.
function betaTreeWishFromFix() {
  const { latitude, longitude } = state.userLocation;
  if (isFarFromForestFix(latitude, longitude)) return null;
  if (state.layers.some((layer) => layer.key === "forest")) return state.userLocation;
  const nearest = nearestTreeTo(latitude, longitude);
  return nearest && nearest.metres <= FAR_FROM_FOREST_METRES ? state.userLocation : null;
}

// Where to measure from: the real fix, High Beach once no fix is coming, or null while the answer is still to come.
function betaTreeWishOrigin(wish) {
  if (hasRealLocation()) return betaTreeWishFromFix();
  if (!Native.geolocation || wish.permission === "denied" || locationRequestRefusal
    || (wish.permission !== "granted" && storedLocationChoice() === "declined")) return DEFAULT_LOCATION;
  if (wish.permission === null) return null;
  // The clock starts once the location question is answered, however long that takes.
  const invite = els.locationInviteBanner;
  // The clock does not run while the invite is up.
  const asking = wish.permission !== "granted" && storedLocationChoice() === null && Boolean(invite && !invite.hidden);
  if (asking) { wish.deadline = 0; return null; }
  wish.deadline = wish.deadline || Date.now() + LOCATION_REQUEST_ABANDON_MS;
  return Date.now() >= wish.deadline ? DEFAULT_LOCATION : null;
}

function betaTreeWishTick(wish) {
  if (betaTreeWish !== wish) return;
  if (betaTreeWishLeft(wish)) { betaTreeWish = null; return; }
  // Too far from the forest there is no nearest tree to walk to: Nearby says so, and the wish is dropped.
  if (isFarFromForest() && !farVerdictAwaitsTowns()) { betaTreeWish = null; return; }
  const origin = betaTreeWishOrigin(wish);
  if (!origin || !wish.treesSettled || !state.dataLoaded || !state.userLocation) {
    setTimeout(betaTreeWishTick, BETA_TREE_POLL_MS, wish);
    return;
  }
  betaTreeWish = null;
  // No trees (the download failed) leaves the person on Nearby and says why.
  const nearest = nearestTreeTo(origin.latitude, origin.longitude);
  if (!nearest) {
    betaTreeNotice({ title: "Trees couldn’t load", text: "Check your connection, then open the app again." });
    return;
  }
  focusOverviewItem("tree", treeHashKey(nearest.tree));
  betaTreeNotice(
    { title: "Showing a tree near High Beach", text: "We don't have your location, so this isn't the tree closest to you.", untilFix: true },
    () => hasRealLocation() || state.selected?.item !== nearest.tree || betaLocationNoticeUp(),
  );
}

// A card already saying why there is no location.
function betaLocationNoticeUp() {
  if (els.locationInviteBanner && !els.locationInviteBanner.hidden) return true;
  return Boolean(els.consentBanner && !els.consentBanner.hidden
    && ["Location is off", "Can't find your location"].includes(els.consentBannerTitle?.textContent));
}

// One of the wish's OK notices: not at all when `skip` says so, else as soon as no question or location invite holds
// the card slot. The optional 3D offer makes way: it is offered again after OK.
function betaTreeNotice(notice, skip = () => false) {
  if (skip()) return;
  if (whenCardSlotFree(() => betaTreeNotice(notice, skip), { invite: true, over3dOffer: true })) return;
  showOkNotice(notice);
  if (notice.untilFix) betaClearNoticeOnFix(notice.title);
}

// Takes a notice that says there is no location away once a real fix lands. Stops looking when the notice has
// been answered or another card has its place.
function betaClearNoticeOnFix(title) {
  const banner = els.consentBanner;
  if (banner.hidden || banner.classList.contains("fading-out") || els.consentBannerTitle?.textContent !== title) return;
  if (!hasRealLocation()) { setTimeout(betaClearNoticeOnFix, BETA_TREE_POLL_MS, title); return; }
  tearDownConsentCard();
  hideNoticeCard(banner);
}

// "Continue without location" on Nearby: the person has chosen to stay on the list.
function betaTreeWishDrop() {
  betaTreeWish = null;
}

// "Try again" on Nearby: the wait starts over with the new request.
function betaTreeWishRestart() {
  if (betaTreeWish) betaTreeWish.deadline = 0;
}

function betaFindNearestTree() {
  // A far tester may already have been moved to the nearest town's page: the wish is made on Nearby.
  if (state.townSlug) chooseTown("");
  else if (!isOverviewScreenActive()) goToInitialView();
  const wish = { path: window.location.pathname, hash: window.location.hash, filters: String(state.overviewFilters), permission: null, deadline: 0, treesSettled: false };
  betaTreeWish = wish;
  Promise.resolve(Native.geolocation ? Native.locationPermissionState() : "unsupported")
    .catch(() => "unknown").then((permission) => { wish.permission = permission; });
  Promise.resolve(betaMapReady).then((data) => data && data.treePromise)
    .catch(() => {}).then(() => { wish.treesSettled = true; });
  betaTreeWishTick(wish);
}

// --- First-launch sign-in card (native app only) -------------------------------------------------------
// One invitation, once per install, for someone who is already in the beta: "Sign in" starts Native.auth,
// "Not now" is remembered. It borrows the floating #consentBanner slot like the 3D offer, so it never stacks on
// another ask, and it waits for map setup, the beta welcome and any other card to be gone. The app cannot know
// whether the person signed in on the website, so the copy only asks. See spec/spec-native.md "First-launch sign-in card".
const NATIVE_SIGNIN_CARD_KEY = "ff-native-signin-card-v1";
const NATIVE_SIGNIN_CARD_COPY = {
  title: "Already in the beta?",
  body: "Sign in to continue as you.",
  signIn: "Sign in",
  notNow: "Not now",
  signingIn: "Signing in…",
  cancel: "Cancel",
  tryAgain: "Try again",
  failed: "Sign-in didn’t work. Please try again.",
};
let nativeSigninCardDone = false; // answered or dismissed on this page (in memory, for storage that cannot be written)

function nativeSigninCardAnswered() {
  if (nativeSigninCardDone) return true;
  try { return localStorage.getItem(NATIVE_SIGNIN_CARD_KEY) !== null; } catch { return false; }
}

function nativeSigninCardRemember() {
  nativeSigninCardDone = true;
  try { localStorage.setItem(NATIVE_SIGNIN_CARD_KEY, "1"); } catch {}
}

// No other first-run ask or card holds the slot: setup finished, welcome closed, no consent, invite or OK card up.
function nativeSigninCardSlotFree() {
  const banner = els.consentBanner;
  if (!banner || !banner.hidden) return false;
  if (els.locationInviteBanner && !els.locationInviteBanner.hidden) return false;
  if (betaOnboardingPending || betaWelcomeBlocksCards()) return false;
  const setup = document.getElementById("onboardingOverlay");
  return !(setup && (!setup.hidden || setup._onboardingActive));
}

// Called wherever the card slot may have just come free (boot's end, the end of first-run setup, a card leaving).
// Shows the card only when it is due and the slot is free now. `next` (the 3D offer, which wants the same slot)
// runs once afterwards: at once when there is nothing to wait for, so the web path stays synchronous.
function nativeSigninCardOffer(next = null) {
  const done = () => { if (typeof next === "function") next(); };
  if (typeof Native === "undefined" || !Native.auth || nativeSigninCardAnswered()) { done(); return; }
  Promise.resolve(Native.auth.ready).catch(() => {}).then(() => {
    if (!nativeSigninCardAnswered() && Native.auth.status === "signedOut" && nativeSigninCardSlotFree()) showNativeSigninCard();
  }).catch((error) => console.error(error)).then(done);
}

function showNativeSigninCard() {
  const banner = els.consentBanner;
  const accept = els.consentBannerAccept;
  const decline = els.consentBannerDecline;
  const copy = NATIVE_SIGNIN_CARD_COPY;
  const auth = Native.auth;
  const opener = document.activeElement;
  tearDownConsentCard();

  const render = () => {
    const progress = auth.status === "inProgress";
    const failed = auth.status === "failed";
    banner.setAttribute("aria-label", copy.title);
    if (els.consentBannerTitle) els.consentBannerTitle.textContent = copy.title;
    if (els.consentBannerText) {
      const note = failed && typeof communityNativeSigninNote === "function" ? communityNativeSigninNote() : "";
      els.consentBannerText.textContent = failed ? (note || copy.failed) : copy.body;
    }
    accept.hidden = false;
    accept.disabled = progress;
    accept.textContent = progress ? copy.signingIn : failed ? copy.tryAgain : copy.signIn;
    decline.hidden = progress && auth.exchanging; // once the link is back there is nothing left to cancel
    decline.textContent = progress ? copy.cancel : copy.notNow;
    decline.removeAttribute("aria-label");
    decline.removeAttribute("title");
  };
  // Focus never falls to <body> while the card is up: the tapped primary is disabled while the browser is open and
  // Cancel goes once the code is being traded, so it moves to Cancel, else the primary, else the card itself.
  const keepFocus = () => {
    const at = document.activeElement;
    const usable = (el) => el === at && !el.hidden && !el.disabled;
    if (banner.contains(at) && (at === banner || usable(accept) || usable(decline))) return;
    if (!decline.hidden && auth.status === "inProgress") decline.focus();
    else if (!accept.disabled) accept.focus();
    else banner.focus();
  };
  const cleanup = () => {
    unsubscribe();
    accept.removeEventListener("click", onAccept);
    decline.removeEventListener("click", onDecline);
    banner.removeEventListener("keydown", onKeydown);
    accept.disabled = false;
    decline.hidden = false;
    for (const el of [accept, decline]) el.removeAttribute("aria-describedby");
    banner.removeAttribute("tabindex");
    consentCardTeardown = null;
  };
  const close = () => {
    cleanup();
    hideNoticeCard(banner);
    const usable = opener && opener !== document.body && typeof opener.focus === "function" && document.contains(opener);
    const target = usable ? opener : document.querySelector('.inspector-actions [aria-current="page"]') || document.getElementById("nearbyToggle");
    if (target && typeof target.focus === "function") target.focus();
  };
  function onAccept() {
    nativeSigninCardRemember();
    auth.start();
  }
  function onDecline() {
    if (auth.status === "inProgress") { auth.cancel(); return; }
    nativeSigninCardRemember();
    close();
  }
  function onKeydown(event) {
    if (event.key === "Escape") { event.preventDefault(); onDecline(); }
  }
  const unsubscribe = auth.onChange((event) => {
    if (event.status === "signedIn") { nativeSigninCardRemember(); close(); return; }
    render();
    if (event.status === "failed") accept.focus(); // "Try again" is where the person's hands already were
    else keepFocus();
  });

  consentCardTeardown = cleanup; // another card taking the slot (an OK notice) clears this one without answering it
  accept.addEventListener("click", onAccept);
  decline.addEventListener("click", onDecline);
  banner.addEventListener("keydown", onKeydown);
  banner.classList.remove("fading-out");
  // The card's words are read with whichever button holds focus (the banner is not a live region: it is shared).
  for (const el of [accept, decline]) el.setAttribute("aria-describedby", "consentBannerText");
  banner.setAttribute("tabindex", "-1");
  render();
  banner.hidden = false;
  accept.focus();
}

function betaNoticesBoot(mapReady, { onboardingPending = false } = {}) {
  betaMapReady = mapReady;
  betaOnboardingPending = Boolean(onboardingPending);
  try {
    // The cookie is always read so it clears; the app has no sign-in to retry on a native build.
    if (takeSigninFailure() && !(typeof Native !== "undefined" && Native.isNative)) showSigninFailedNotice();
  } catch (error) { console.error(error); }
  betaWelcomeMaybeShow(mapReady).catch((error) => console.error(error));
}
