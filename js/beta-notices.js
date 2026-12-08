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
const SIGNIN_FAILED_COPY = "Sign-in didn't work. Please try again.";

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
function signinRetryHref() {
  let path = "/nearby";
  try {
    const here = location.pathname || "";
    if (here.startsWith("/") && !here.startsWith("//") && here !== "/" && here !== "/app" && !here.startsWith("/api/")) path = here;
  } catch {}
  return `/api/auth/login?return=${path}`;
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
  title.textContent = "You're in the beta";
  const body = betaNoticeEl("p", "beta-welcome-body", { id: "betaWelcomeBody" });
  body.textContent = community
    ? "Community is now in your menu: star the finds you spot, see what others have found and earn points as you explore."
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

  const dismiss = () => {
    overlay.removeEventListener("keydown", onKeydown);
    overlay.remove();
    if (opener && typeof opener.focus === "function" && document.contains(opener)) opener.focus();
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
      overlay.removeEventListener("keydown", onKeydown);
      overlay.remove();
      if (typeof openCommunityOrFeedback === "function") openCommunityOrFeedback();
    });
  }
  document.body.append(overlay);
  primary.focus();
}

// Shows the welcome once the map is usable. A first visit is still in onboarding (or about to be
// offered it), so the welcome waits for a later boot and the key stays "pending" until it has been seen.
async function betaWelcomeMaybeShow(mapReady) {
  if (betaWelcomeState() !== "pending") return false;
  if (typeof hasCompletedOnboarding === "function" && !hasCompletedOnboarding()) return false;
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

function betaNoticesBoot(mapReady) {
  try {
    // The cookie is always read so it clears; the app has no sign-in to retry on a native build.
    if (takeSigninFailure() && !(typeof Native !== "undefined" && Native.isNative)) showSigninFailedNotice();
  } catch (error) { console.error(error); }
  betaWelcomeMaybeShow(mapReady).catch((error) => console.error(error));
}
