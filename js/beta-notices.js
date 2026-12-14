// Epping Forest Finds — beta hand-off notices: two small, app-level messages that arrive from a page
// outside the app.
//
//  1. "You're in the beta": shown once after /beta/<code> redeems an invite. beta.html leaves
//     localStorage "ff-beta-welcome-v1" = "pending" just before it sends the person to /nearby; the
//     next boot shows the welcome and sets the key to "shown", so it never comes back.
//  2. "Sign-in didn't work": /api/auth/callback sets the short-lived cookie ff_signin_result=failed and
//     redirects back to the screen the person was on; the app reads and clears it on boot and says so.
//
// A third, native-app-only card (the first-launch sign-in invitation) lives at the end of this file: see below.
// A classic script loaded before js/app.js (see app.html). Declarations only: nothing runs until
// app.js boot() calls betaNoticesBoot(). See spec/spec-community.md "Beta hand-off notices".

const BETA_WELCOME_KEY = "ff-beta-welcome-v1";
const BETA_WELCOME_FEATURES_WAIT_MS = 2500;
const SIGNIN_FAILED_COPY = "Sign-in didn’t work. Please try again.";
let betaMapReady = null;
let betaOnboardingPending = false; // first-run onboarding is still to finish on this page (in memory, never storage)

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

function betaNoticeEl(tag, className, attrs = {}) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

function showSigninFailedNotice() {
  if (document.getElementById("signinFailedNotice")) return;
  const notice = betaNoticeEl("div", "beta-notice-toast", { id: "signinFailedNotice", role: "alert" });
  const text = betaNoticeEl("p", "beta-notice-toast-text");
  text.textContent = SIGNIN_FAILED_COPY;
  const actions = betaNoticeEl("div", "beta-notice-toast-actions");
  const retry = betaNoticeEl("a", "button", { id: "signinFailedRetry", href: signinRetryHref() });
  retry.textContent = "Try again";
  const dismiss = betaNoticeEl("button", "onboarding-skip-btn", { id: "signinFailedDismiss", type: "button" });
  dismiss.textContent = "Dismiss";
  dismiss.addEventListener("click", () => notice.remove());
  notice.addEventListener("keydown", (event) => { if (event.key === "Escape") notice.remove(); });
  actions.append(retry, dismiss);
  notice.append(text, actions);
  document.body.append(notice);
}

function showBetaWelcome({ community }) {
  if (document.getElementById("betaWelcomeOverlay")) return;
  const opener = document.activeElement;
  const overlay = betaNoticeEl("div", "onboarding-overlay beta-welcome-overlay", {
    id: "betaWelcomeOverlay", role: "dialog", "aria-modal": "true", "aria-labelledby": "betaWelcomeTitle", "aria-describedby": "betaWelcomeBody",
  });
  const card = betaNoticeEl("div", "onboarding-card beta-welcome-card");
  const close = betaNoticeEl("button", "onboarding-close", { type: "button", "aria-label": "Close" });
  close.textContent = "×";
  const title = betaNoticeEl("h2", "beta-welcome-title", { id: "betaWelcomeTitle" });
  title.textContent = "You’re in the beta";
  const body = betaNoticeEl("p", "beta-welcome-body", { id: "betaWelcomeBody" });
  body.textContent = community
    ? "Community is now in your menu: check the trees and places you come across, add anything that’s missing and earn coins as you explore."
    : "Thanks for helping test Epping Forest Finds. New features will turn on for you as they are ready.";
  const actions = betaNoticeEl("div", "beta-welcome-actions");
  const gotIt = betaNoticeEl("button", community ? "onboarding-skip-btn" : "button", { id: "betaWelcomeGotIt", type: "button" });
  gotIt.textContent = "Got it";
  let primary = gotIt;
  let openCommunityButton = null;
  if (community) {
    openCommunityButton = betaNoticeEl("button", "button", { id: "betaWelcomeOpenCommunity", type: "button" });
    openCommunityButton.textContent = "Open Community";
    primary = openCommunityButton;
    actions.append(openCommunityButton, gotIt);
  } else {
    actions.append(gotIt);
  }
  card.append(close, title, body, actions);
  overlay.append(card);

  // Keeps keyboard focus inside while open, even if something outside took it.
  const onFocusIn = (event) => {
    if (!overlay.contains(event.target)) primary.focus();
  };
  const teardown = () => {
    overlay.removeEventListener("keydown", onKeydown);
    document.removeEventListener("focusin", onFocusIn);
    overlay.remove();
    // The sign-in card and the 3D offer were held back while the welcome was up; the slot is free now (sign-in first).
    nativeSigninCardOffer(() => { if (typeof showMotionPrompt === "function") showMotionPrompt(); });
  };
  const dismiss = () => {
    teardown();
    // At boot the opener is usually <body>: land on the current nav tab, a stable place to Tab on from.
    const usable = opener && opener !== document.body && typeof opener.focus === "function" && document.contains(opener);
    const target = usable ? opener : document.querySelector('.inspector-actions [aria-current="page"]') || document.getElementById("nearbyToggle");
    if (target && typeof target.focus === "function") target.focus();
  };
  const onKeydown = (event) => {
    if (event.key === "Escape") { event.preventDefault(); dismiss(); return; }
    if (event.key !== "Tab") return;
    const focusable = [...overlay.querySelectorAll("button")];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  overlay.addEventListener("keydown", onKeydown);
  close.addEventListener("click", dismiss);
  gotIt.addEventListener("click", dismiss);
  overlay.addEventListener("click", (event) => { if (event.target === overlay) dismiss(); });
  if (openCommunityButton) {
    openCommunityButton.addEventListener("click", () => {
      teardown();
      if (typeof openCommunityOrFeedback === "function") openCommunityOrFeedback();
    });
  }
  document.body.append(overlay);
  document.addEventListener("focusin", onFocusIn);
  primary.focus();
}

// True while the beta welcome is on screen or still due on this boot, so a floating card holds back.
function betaWelcomeBlocksCards() {
  if (document.getElementById("betaWelcomeOverlay")) return true;
  return betaMapReady !== null && betaWelcomeState() === "pending";
}

// The first-run ask has ended (answered, declined or dismissed), so the held welcome may show.
// Called from betaWelcomeAfterFirstRun() in permission-asks.js; clears the in-memory hold.
function betaWelcomeAfterOnboarding() {
  betaOnboardingPending = false;
  return betaWelcomeMaybeShow();
}

// Shows the welcome once the map is usable. While first-run setup is unfinished it waits (the in-memory
// flag betaOnboardingPending, set by betaNoticesBoot) and the stored key stays "pending";
// betaWelcomeAfterOnboarding() clears the flag and calls this again when the first-run ask ends.
async function betaWelcomeMaybeShow(mapReady = betaMapReady) {
  if (betaWelcomeState() !== "pending") return false;
  if (betaMapReady === null) return false; // boot has not started; its own call follows
  if (betaOnboardingPending) return false;
  try { await mapReady; } catch {}
  // Whether Community is on decides the copy and the action: ask, briefly, rather than guess.
  if (!communityFeaturesKnown()) {
    await Promise.race([communityRefreshFeatures(), new Promise((resolve) => setTimeout(resolve, BETA_WELCOME_FEATURES_WAIT_MS))]);
  }
  if (betaWelcomeState() !== "pending") return false;
  const overlay = document.getElementById("onboardingOverlay");
  if (overlay && overlay._onboardingActive) return false;
  betaWelcomeSetState("shown");
  showBetaWelcome({ community: communityEnabled() });
  return true;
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
