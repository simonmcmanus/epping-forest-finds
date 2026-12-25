// The beta testers' leaderboard on the Community screen (spec-community.md, "Testers' leaderboard"). The server decides
// who may read it (netlify/functions/community-leaderboard.js). What it answers is kept in memory only, for the account
// it was answered to, and only this section of the screen is ever redrawn.
const COMMUNITY_LEADERBOARD_URL = "/api/community/leaderboard";
let communityLeaderboardKept = null; // { account, data }
let communityLeaderboardSeq = 0;

// The signed-in account the board may be shown to, or "" for no one.
function communityLeaderboardAccount() {
  const account = communityReadAccount();
  return communityEnabled() && account && account.signedIn && account.account ? account.account : "";
}

function communityLeaderboardRowHtml(row, apart) {
  return `<li class="community-board-row${row.you ? " is-you" : ""}${apart ? " is-apart" : ""}" value="${Number(row.rank)}">
      <span class="community-board-place" aria-hidden="true">${Number(row.rank)}</span>
      <span class="community-board-who"><span class="community-board-name">${escapeHtml(row.name)}${row.you ? ` <span class="community-pill">You</span>` : ""}</span><span class="community-board-rank">${escapeHtml(row.rankName)}</span></span>
      <span class="community-board-coins"><strong>${Number(row.coins)}</strong> ${pointsCurrencyWord(row.coins)}</span>
    </li>`;
}

function communityLeaderboardListHtml(data) {
  if (!data.rows.length) return uiEmptyStateHtml({ className: "community-empty", title: "No one is on the board yet", hintHtml: `Check a tree to earn ${POINTS_CURRENCY.plural} and be the first.` });
  const own = data.rows.some((row) => row.you);
  // Your own row from further down is set apart from the top ones: the places between are not listed.
  const rows = data.rows.map((row, i) => communityLeaderboardRowHtml(row, i > 0 && row.rank > data.rows[i - 1].rank + 1)).join("");
  return `${own ? "" : `<p class="community-account-note">You're not on the board yet. Earn ${POINTS_CURRENCY.plural} to join it.</p>`}<ol class="community-board">${rows}</ol>`;
}

// state: "loading" | "offline" | "error" | "ready". A list already loaded stays up beside an offline or error note.
function communityLeaderboardBodyHtml(state) {
  const data = communityLeaderboardKept && communityLeaderboardKept.data;
  const list = data ? communityLeaderboardListHtml(data) : "";
  const retry = `<button type="button" class="button button-ghost button-small" data-action="community-leaderboard-retry">Try again</button>`;
  if (state === "offline") return `<p class="community-account-note">${data ? "You're offline. This is the last list loaded." : "You're offline. The leaderboard shows when you're back online."}</p>${list}`;
  if (state === "error") return `<p class="community-account-note">Couldn't ${data ? "update" : "load"} the leaderboard just now. ${retry}</p>${list}`;
  if (state === "loading") return `<div class="community-skel-rows" aria-hidden="true"><span></span><span></span></div><p class="sr-only">Loading the leaderboard</p>`;
  return list;
}

// Part of the Community screen's markup. A list already held for this account is drawn with the screen.
function communityLeaderboardHtml() {
  if (!communityEnabled()) return "";
  const kept = communityIdentityConfirmed && communityLeaderboardKept && communityLeaderboardKept.account === communityLeaderboardAccount();
  return `<section class="settings-section community-reports community-leaderboard" id="communityLeaderboard" aria-labelledby="communityLeaderboardHeading"${kept ? "" : " hidden"}>
      <h3 class="settings-section-title" id="communityLeaderboardHeading" tabindex="-1">Leaderboard</h3>
      <p class="community-board-about">Only beta testers can see this. Updated about every hour.</p>
      <div data-leaderboard="body" aria-live="polite">${kept ? communityLeaderboardBodyHtml("ready") : ""}</div>
    </section>`;
}

function communityLeaderboardPaint(state) {
  const host = document.getElementById("communityLeaderboard");
  if (!host) return;
  host.hidden = false;
  host.setAttribute("aria-busy", state === "loading" ? "true" : "false");
  const body = host.querySelector('[data-leaderboard="body"]');
  const html = communityLeaderboardBodyHtml(state);
  // An unchanged answer rewrites nothing.
  if (body.communityPainted !== html) { body.innerHTML = html; body.communityPainted = html; }
}

// Signed out, another account, or no longer a member: nothing of the last list stays in memory or on screen.
function communityLeaderboardClear() {
  communityLeaderboardKept = null;
  communityLeaderboardSeq += 1;
  const host = document.getElementById("communityLeaderboard");
  if (!host) return;
  host.hidden = true;
  const body = host.querySelector('[data-leaderboard="body"]');
  if (!body) return;
  body.innerHTML = "";
  body.communityPainted = "";
}

async function communityLeaderboardLoad() {
  if (!document.getElementById("communityLeaderboard")) return;
  const account = communityLeaderboardAccount();
  if (!account) return communityLeaderboardClear();
  if (communityLeaderboardKept && communityLeaderboardKept.account !== account) communityLeaderboardClear();
  const seq = ++communityLeaderboardSeq;
  if (!navigator.onLine) return communityLeaderboardPaint("offline");
  communityLeaderboardPaint(communityLeaderboardKept ? "ready" : "loading");
  let status = 0;
  let data = null;
  try {
    const response = await fetch(COMMUNITY_LEADERBOARD_URL, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    status = response.status;
    if (response.ok) data = await response.json();
  } catch { /* no answer: the error state below */ }
  if (seq !== communityLeaderboardSeq || communityLeaderboardAccount() !== account) return;
  // The server says this person may not read it (or has no such thing): the section goes.
  if (status === 401 || status === 403 || status === 404) {
    communityLeaderboardClear();
    if (status === 403) communityRefreshFeatures();
    return;
  }
  if (!data || !Array.isArray(data.rows)) return communityLeaderboardPaint(navigator.onLine ? "error" : "offline");
  communityLeaderboardKept = { account, data };
  communityLeaderboardPaint("ready");
}

if (typeof window !== "undefined" && window.addEventListener && typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("click", (event) => {
    if (!(event.target && event.target.closest && event.target.closest("[data-action='community-leaderboard-retry']"))) return;
    // The button goes with the redraw, so the keyboard is left on the section's heading.
    const heading = document.getElementById("communityLeaderboardHeading");
    if (heading) heading.focus({ preventScroll: true });
    communityLeaderboardLoad();
  });
  window.addEventListener("online", () => { communityLeaderboardLoad(); });
  // Another tab signed out or in as someone else.
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === COMMUNITY_ACCOUNT_KEY) communityLeaderboardClear();
  });
}
