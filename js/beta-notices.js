// Epping Forest Finds — beta hand-off notices: two small, app-level messages that arrive from a page
// outside the app.
//
//  1. "You're in the beta": shown once after /beta/<code> redeems an invite. beta.html leaves
//     localStorage "ff-beta-welcome-v1" = "pending" just before it sends the person to /nearby; the
//     next boot shows the welcome and sets the key to "shown", so it never comes back.
//  2. "Sign-in didn't work": /api/auth/callback sets the short-lived cookie ff_signin_result=failed and
//     redirects back to the screen the person was on; the app reads and clears it on boot and says so.
//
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

// The install step of the welcome: the last thing in the beta signup flow. Pure so it can be tested:
// "prompt" (a captured beforeinstallprompt can be shown), "ios" (Safari has no install API, so tell the
// person where the Share button is) or "none" (already installed, the native shell, or nothing to offer).
const BETA_INSTALL_PROMPT_COPY = "Install the app for a shortcut on your home screen or desktop that opens full screen.";
const BETA_INSTALL_DONE_COPY = "Installed. Look for it on your home screen or desktop.";
const BETA_INSTALL_DECLINED_COPY = "No problem. You can add it later from your browser’s menu.";
const BETA_INSTALL_PENDING_COPY = "Check your browser’s install prompt.";
const BETA_INSTALL_IOS_COPY = "To add it to your Home Screen, tap the Share button, then Add to Home Screen.";

function isIosDevice({ userAgent = "", platform = "", maxTouchPoints = 0 } = {}) {
  if (/iPhone|iPad|iPod/.test(userAgent)) return true;
  return platform === "MacIntel" && maxTouchPoints > 1; // iPadOS reports itself as a Mac
}

function betaInstallMode({ hasPrompt = false, standalone = false, isNative = false, userAgent = "", platform = "", maxTouchPoints = 0 } = {}) {
  if (standalone || isNative) return "none";
  if (hasPrompt) return "prompt";
  return isIosDevice({ userAgent, platform, maxTouchPoints }) ? "ios" : "none";
}

function betaInstallStandalone() {
  try {
    if (navigator.standalone === true) return true;
    return Boolean(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  } catch { return false; }
}

function betaInstallEnvironment(hasPrompt) {
  return {
    hasPrompt,
    standalone: betaInstallStandalone(),
    isNative: typeof Native !== "undefined" && Boolean(Native.isNative),
    userAgent: navigator.userAgent || "",
    platform: navigator.platform || "",
    maxTouchPoints: navigator.maxTouchPoints || 0,
  };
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
    ? "Community is now in your menu: check the trees and places you come across, add anything that’s missing and earn stars as you explore."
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
  // Install step, decided once when the dialog opens (a prompt that arrives later adds nothing), below the
  // actions: a polite status line (the hint, then the outcome after a tap) and, on Chromium only, a secondary
  // button. After a tap the button stays in layout but is hidden, so nothing above or below it moves.
  const installHint = betaNoticeEl("p", "beta-welcome-hint", { id: "betaWelcomeInstallHint", role: "status", "aria-live": "polite" });
  const installButton = betaNoticeEl("button", "beta-welcome-install-btn", { id: "betaWelcomeInstall", type: "button" });
  installButton.textContent = "Add to your device";
  const installRow = betaNoticeEl("div", "beta-welcome-install");
  let installPrompt = (typeof state !== "undefined" && state && state.installPrompt) || null;
  let installSettled = false; // a tap has been answered: later events must not rewrite or remove the line
  const keepFocusInside = () => {
    if (document.activeElement === installButton || !overlay.contains(document.activeElement)) primary.focus();
  };
  const clearInstallRow = () => {
    installRow.remove();
    overlay.setAttribute("aria-describedby", "betaWelcomeBody");
    keepFocusInside();
  };
  const installMode = betaInstallMode(betaInstallEnvironment(Boolean(installPrompt)));
  if (installMode !== "none") {
    installHint.textContent = installMode === "ios" ? BETA_INSTALL_IOS_COPY : BETA_INSTALL_PROMPT_COPY;
    installRow.append(installHint);
    if (installMode === "prompt") installRow.append(installButton);
    overlay.setAttribute("aria-describedby", "betaWelcomeBody betaWelcomeInstallHint");
  }
  const onAppInstalled = () => {
    installPrompt = null;
    if (typeof state !== "undefined" && state) state.installPrompt = null;
    if (!installSettled && installRow.isConnected) clearInstallRow();
  };
  window.addEventListener("appinstalled", onAppInstalled);
  // The × and the title stay on the card; the rest scrolls in its own region (which starts below the ×).
  const scroll = betaNoticeEl("div", "beta-welcome-scroll");
  scroll.append(body, actions);
  if (installMode !== "none") scroll.append(installRow);
  card.append(close, title, scroll);
  overlay.append(card);

  // Keeps keyboard focus inside while open, even if something outside took it.
  const onFocusIn = (event) => {
    if (!overlay.contains(event.target)) primary.focus();
  };
  const teardown = () => {
    overlay.removeEventListener("keydown", onKeydown);
    window.removeEventListener("appinstalled", onAppInstalled);
    document.removeEventListener("focusin", onFocusIn);
    overlay.remove();
    // The 3D offer was held back while the welcome was up; the slot is free now.
    if (typeof showMotionPrompt === "function") showMotionPrompt();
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
    // Only controls a person can reach: the install button is disabled while its prompt is pending and hidden once answered.
    const focusable = [...overlay.querySelectorAll("button")].filter((button) => !button.disabled && button.style.visibility !== "hidden");
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  overlay.addEventListener("keydown", onKeydown);
  close.addEventListener("click", dismiss);
  gotIt.addEventListener("click", dismiss);
  overlay.addEventListener("click", (event) => { if (event.target === overlay) dismiss(); });
  installButton.addEventListener("click", async () => {
    const prompt = (typeof state !== "undefined" && state && state.installPrompt) || installPrompt;
    if (!prompt) { clearInstallRow(); return; }
    // One prompt per captured event: forget it first so a second tap can never reuse it.
    installPrompt = null;
    if (typeof state !== "undefined" && state) state.installPrompt = null;
    installSettled = true;
    installHint.style.minHeight = `${installHint.getBoundingClientRect().height}px`; // a shorter answer must not shrink the card
    installHint.textContent = BETA_INSTALL_PENDING_COPY;
    installButton.disabled = true; // stays visible while the browser's prompt is open: it may never answer
    keepFocusInside();
    let accepted = false;
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      accepted = Boolean(choice && choice.outcome === "accepted");
    } catch (error) { console.error(error); }
    installButton.style.visibility = "hidden"; // answered: out of the tab order and the a11y tree, space kept
    installHint.textContent = accepted ? BETA_INSTALL_DONE_COPY : BETA_INSTALL_DECLINED_COPY;
  });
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

function betaNoticesBoot(mapReady, { onboardingPending = false } = {}) {
  betaMapReady = mapReady;
  betaOnboardingPending = Boolean(onboardingPending);
  try {
    // The cookie is always read so it clears; the app has no sign-in to retry on a native build.
    if (takeSigninFailure() && !(typeof Native !== "undefined" && Native.isNative)) showSigninFailedNotice();
  } catch (error) { console.error(error); }
  betaWelcomeMaybeShow(mapReady).catch((error) => console.error(error));
}
