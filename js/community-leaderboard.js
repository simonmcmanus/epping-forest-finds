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
      <span class="community-board-place" aria-hidden="true">${Number(row.rank)}</span><span class="sr-only">Rank ${Number(row.rank)}</span>
      <span class="community-board-who"><span class="community-board-name">${escapeHtml(row.name)}${row.you ? ` <span class="community-pill">You</span>` : ""}</span><span class="community-board-rank">${escapeHtml(row.rankName)}</span></span>
      <span class="community-board-coins"><strong>${Number(row.coins)}</strong> ${pointsCurrencyWord(row.coins)}</span>
    </li>`;
}

function communityLeaderboardListHtml(data) {
  if (!data.rows.length) return uiEmptyStateHtml({ className: "community-empty", title: "No one is on the board yet", hintHtml: `Check a tree to earn ${POINTS_CURRENCY.plural} and be the first.` });
  const own = data.rows.some((row) => row.you);
  // Your own row from further down is set apart from the top ones: the places between are not listed.
  const rows = data.rows.map((row, i) => communityLeaderboardRowHtml(row, i > 0 && row.rank > data.rows[i - 1].rank + 1)).join("");
  return `${own ? "" : `<p class="community-account-note">You're not on the board yet. New ${POINTS_CURRENCY.plural} appear within about an hour.</p>`}<ol class="community-board">${rows}</ol>`;
}

// state: "loading" | "offline" | "error" | "ready". A list already loaded stays up beside an offline or error note.
function communityLeaderboardBodyHtml(state) {
  const data = communityLeaderboardKept && communityLeaderboardKept.data;
  const list = data ? communityLeaderboardListHtml(data) : "";
  const retry = `<button type="button" class="button button-ghost button-small" data-action="community-leaderboard-retry">Try again</button>`;
  if (state === "offline") return `<p class="community-account-note">${data ? "You're offline. This is the last list loaded." : "You're offline. The leaderboard shows when you're back online."}</p>${list}`;
  if (state === "error") return `<p class="community-account-note">Couldn't ${data ? "update" : "load"} the leaderboard just now. ${retry}</p>${list}`;
  if (state === "loading") return `<div class="community-skel-rows" aria-hidden="true"><span></span><span></span></div>`;
  return list;
}

// A 403 asks again what this account has; a 401 asks who is signed in (which may answer that the account was deleted).
// A check already on its way was asked before the refusal and may still say signed in: it is waited for and asked anew.
function communityAfterRefusal(status) {
  if (status === 403) communityRefreshFeatures();
  if (status === 401) Promise.resolve(communityAccountInflight).catch(() => {}).then(communityRefreshAccount).then(communityRepaintIfSignedOut, () => {});
}

// Settings is redrawn only if the check found no one signed in: a redraw drops the notes under Your account.
function communityRepaintIfSignedOut() {
  const account = communityReadAccount();
  if ((!account || !account.signedIn) && typeof settingsRepaintAccount === "function") settingsRepaintAccount();
}

// Part of the Community screen's markup. A list already held for this account is drawn with the screen.
function communityLeaderboardHtml() {
  if (!communityEnabled()) return "";
  const kept = communityIdentityConfirmed && communityLeaderboardKept && communityLeaderboardKept.account === communityLeaderboardAccount();
  // The status is outside the section (which is hidden until there is something to show) and drawn empty, so what is
  // written into it later is announced. Only it is live: a whole list read out on every redraw would bury the screen.
  return `<p class="sr-only" role="status" data-leaderboard="status"></p>
    <section class="settings-section community-reports community-leaderboard" id="communityLeaderboard" aria-labelledby="communityLeaderboardHeading"${kept ? "" : " hidden"}>
      <h3 class="settings-section-title" id="communityLeaderboardHeading" tabindex="-1">Leaderboard</h3>
      <p class="community-board-about">Only beta testers can see this. Updated about every hour. <button type="button" class="inline-text-button" data-action="community-name-edit">Change your name</button></p>
      <div data-leaderboard="body">${kept ? communityLeaderboardBodyHtml("ready") : ""}</div>
    </section>`;
}

// What a screen reader is told about the list: one short line for each state.
function communityLeaderboardStatusText(state) {
  if (state === "loading") return "Loading the leaderboard";
  if (state === "offline") return "You're offline.";
  if (state === "error") return `Couldn't ${communityLeaderboardKept ? "update" : "load"} the leaderboard just now.`;
  return "Leaderboard loaded";
}

function communityLeaderboardAnnounce(text) {
  const status = document.querySelector('[data-leaderboard="status"]');
  if (status && status.textContent !== text) status.textContent = text;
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
  communityLeaderboardAnnounce(communityLeaderboardStatusText(state));
}

// Signed out, another account, or no longer a member: nothing of the list or the name stays in memory or on screen.
function communityLeaderboardClear() {
  communityNameClear();
  communityLeaderboardHide();
}

// The list alone goes. Used when who is signed in could not be checked: a name typed and not saved stays.
function communityLeaderboardHide() {
  communityLeaderboardKept = null;
  communityLeaderboardSeq += 1;
  const host = document.getElementById("communityLeaderboard");
  if (!host) return;
  host.hidden = true;
  communityLeaderboardAnnounce("");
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
    communityAfterRefusal(status);
    return;
  }
  if (!data || !Array.isArray(data.rows)) return communityLeaderboardPaint(navigator.onLine ? "error" : "offline");
  communityLeaderboardKept = { account, data };
  communityLeaderboardPaint("ready");
}

// --- Your name on the board, in Settings ------------------------------------------------------------------------------
// Kept in memory only, for the account it was read for. `draft` is what has been typed and not saved, so leaving
// Settings or a failed save never loses it.
const COMMUNITY_NAME_URL = "/api/community/name";
const COMMUNITY_NAME_SAVE_FAILED = "Couldn't save your name just now. Try again.";
let communityName = null; // { account, data: { name, shown, fallback } | null, draft, busy, note, invalid }
let communityNameSeq = 0;
let communityNameFocusWanted = false;

// Part of the Settings screen's markup: hidden until communityNameSync knows a beta member is signed in.
function settingsBoardNameHtml() {
  return `<section class="settings-section" id="settingsBoardName" aria-labelledby="settingsBoardNameHeading" hidden>
      <h3 class="settings-section-title" id="settingsBoardNameHeading" tabindex="-1">Leaderboard name</h3>
      <form id="settingsBoardNameForm" class="settings-board-name" novalidate hidden>
        <p class="settings-description">Other testers see you as <strong data-name="shown"></strong>.</p>
        <label class="settings-label" for="settingsBoardNameInput">Your name</label>
        <input id="settingsBoardNameInput" class="report-input" type="text" maxlength="30" autocomplete="nickname" enterkeyhint="done" aria-describedby="settingsBoardNameHint">
        <p class="settings-description" id="settingsBoardNameHint">Up to 30 letters. Leave it blank to use <span data-name="fallback"></span>.</p>
        <button class="button button-ghost button-small settings-btn" type="submit">Save name</button>
      </form>
      <p id="settingsBoardNameStatus" class="report-note" role="status" aria-live="polite"></p>
      <button type="button" class="button button-ghost button-small settings-btn" data-action="community-name-retry" hidden>Try again</button>
    </section>`;
}

function communityNamePaint() {
  const section = document.getElementById("settingsBoardName");
  if (!section || !communityName) return;
  const { data, draft, busy, invalid } = communityName;
  let { note } = communityName;
  if (!data && !note) note = "Loading your name…";
  section.hidden = false;
  section.querySelector("form").hidden = !data;
  const input = section.querySelector("input");
  if (data) {
    for (const key of ["shown", "fallback"]) section.querySelector(`[data-name="${key}"]`).textContent = data[key];
    input.placeholder = data.fallback;
    const value = draft === null ? data.name : draft;
    if (input.value !== value) input.value = value; // left alone otherwise, so the caret stays put
  }
  input.readOnly = busy === "saving";
  if (invalid) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
  input.setAttribute("aria-describedby", `settingsBoardNameHint${invalid ? " settingsBoardNameStatus" : ""}`);
  const save = section.querySelector('[type="submit"]');
  save.textContent = busy === "saving" ? "Saving…" : "Save name";
  if (busy === "saving") save.setAttribute("aria-disabled", "true"); else save.removeAttribute("aria-disabled");
  const status = section.querySelector("#settingsBoardNameStatus");
  if (status.textContent !== note) status.textContent = note;
  // Only a save that did not go through leaves something typed beside a note.
  status.classList.toggle("is-error", Boolean(note) && draft !== null);
  section.querySelector('[data-action="community-name-retry"]').hidden = Boolean(data) || busy === "loading" || !navigator.onLine || !note;
  // Arrived from the leaderboard's "Change your name" (or pressed Try again): once the row is its full height.
  if (communityNameFocusWanted && busy !== "loading") {
    communityNameFocusWanted = false;
    communityNameReveal(section);
  }
}

// Settings opened afresh: an earlier wish to be taken to the name row does not carry into it.
function communityNameForgetFocus() {
  communityNameFocusWanted = false;
}

// A screen sliding in goes back to its top when it lands, so the scroll waits for that.
function communityNameReveal(section) {
  const show = () => {
    if (!section.isConnected || section.hidden) return;
    section.querySelector("h3").focus({ preventScroll: true });
    section.scrollIntoView({ block: "start" });
  };
  const slide = typeof _transitionAnimation !== "undefined" ? _transitionAnimation : null;
  if (slide) slide.finished.then(show, () => {});
  else show();
}

// Signed out, another account, or no longer a member: the name and anything typed go.
function communityNameClear() {
  communityName = null;
  communityNameSeq += 1;
  const section = document.getElementById("settingsBoardName");
  if (!section) return;
  section.hidden = true;
  const input = section.querySelector("input");
  if (input) { input.value = ""; input.placeholder = ""; }
  for (const el of section.querySelectorAll("[data-name], #settingsBoardNameStatus")) el.textContent = "";
}

// Brings an open Settings screen in step with who is signed in. Safe to call often: each screen asks the server once.
function communityNameSync() {
  const section = document.getElementById("settingsBoardName");
  if (!section || section.communityNameRefused) return;
  const account = communityLeaderboardAccount();
  if (!account) return communityNameClear();
  // Online, a remembered account may be a previous person's until /api/auth/me has confirmed it.
  if (!communityIdentityConfirmed && navigator.onLine) { section.hidden = true; return; }
  if (!communityName || communityName.account !== account) {
    communityNameClear();
    communityName = { account, data: null, draft: null, busy: "", note: "", invalid: false };
    section.communityNameAsked = false;
  } else if (!section.communityNameAsked && communityName.busy !== "saving") {
    communityName.note = "";
    communityName.invalid = false;
  }
  if (section.communityNameAsked) return communityNamePaint();
  communityNameLoad();
}

// The server says this person has no name to set: the section goes.
function communityNameRefused(status) {
  const section = document.getElementById("settingsBoardName");
  if (section) section.communityNameRefused = true; // not asked again by the redraw the features answer brings
  communityNameClear();
  communityAfterRefusal(status);
}

async function communityNameRequest(options) {
  try {
    const response = await fetch(COMMUNITY_NAME_URL, { cache: "no-store", signal: AbortSignal.timeout(8000), ...options });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}

async function communityNameLoad() {
  const section = document.getElementById("settingsBoardName");
  const kept = communityName;
  if (!section || !kept || kept.busy) return communityNamePaint();
  if (!navigator.onLine) {
    if (!kept.data) kept.note = "You're offline. Your leaderboard name shows when you're back online.";
    return communityNamePaint();
  }
  section.communityNameAsked = true;
  const seq = ++communityNameSeq;
  kept.busy = "loading";
  if (!kept.data) kept.note = "";
  communityNamePaint();
  const { status, body } = await communityNameRequest();
  if (seq !== communityNameSeq || communityName !== kept || communityLeaderboardAccount() !== kept.account) return;
  kept.busy = "";
  if (status === 401 || status === 403 || status === 404) return communityNameRefused(status);
  if (status === 200 && body && typeof body.shown === "string") kept.data = body;
  else if (!kept.data) kept.note = "Couldn't load your name just now.";
  communityNamePaint();
}

async function communityNameSave() {
  const kept = communityName;
  const input = document.getElementById("settingsBoardNameInput");
  if (!input || !kept || !kept.data || kept.busy === "saving") return;
  const name = input.value;
  kept.draft = name;
  kept.invalid = false;
  if (!navigator.onLine) {
    kept.note = "You're offline. Your name has not been saved. Try again when you're online.";
    return communityNamePaint();
  }
  const seq = ++communityNameSeq; // a load still in flight is now out of date
  kept.busy = "saving";
  kept.note = "";
  communityNamePaint();
  const { status, body } = await communityNameRequest({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
  if (seq !== communityNameSeq || communityName !== kept || communityLeaderboardAccount() !== kept.account) return;
  kept.busy = "";
  if (status === 401 || status === 403 || status === 404) return communityNameRefused(status);
  if (status === 200 && body && typeof body.shown === "string") {
    kept.data = body;
    kept.draft = null;
    kept.note = `Saved. Testers now see you as ${body.shown}.`;
    communityLeaderboardRename(kept.account, body.shown);
  } else {
    kept.invalid = status === 400;
    kept.note = (status === 400 || status === 429) && body && body.error ? body.error : COMMUNITY_NAME_SAVE_FAILED;
  }
  communityNamePaint();
}

// The list already held shows the new name at once; one still on its way is out of date.
function communityLeaderboardRename(account, name) {
  communityLeaderboardSeq += 1;
  const kept = communityLeaderboardKept;
  if (!kept || kept.account !== account) return;
  for (const row of kept.data.rows) if (row.you) row.name = name;
}

if (typeof window !== "undefined" && window.addEventListener && typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("click", (event) => {
    if (!(event.target && event.target.closest && event.target.closest("[data-action='community-leaderboard-retry']"))) return;
    // The button goes with the redraw, so the keyboard is left on the section's heading.
    const heading = document.getElementById("communityLeaderboardHeading");
    if (heading) heading.focus({ preventScroll: true });
    communityLeaderboardLoad();
  });
  document.addEventListener("click", (event) => {
    const control = event.target && event.target.closest && event.target.closest("[data-action='community-name-edit'], [data-action='community-name-retry']");
    if (!control) return;
    if (control.dataset.action === "community-name-edit") {
      openSettings();
      communityNameFocusWanted = true;
      if (communityName) communityNamePaint();
      return;
    }
    communityNameFocusWanted = true;
    control.closest("section").querySelector("h3").focus({ preventScroll: true });
    if (communityName) communityName.note = "";
    communityNameLoad();
  });
  document.addEventListener("input", (event) => {
    if (!event.target || event.target.id !== "settingsBoardNameInput" || !communityName) return;
    communityName.draft = event.target.value;
    communityName.invalid = false;
    communityName.note = "";
    communityNamePaint();
  });
  document.addEventListener("submit", (event) => {
    if (!event.target || event.target.id !== "settingsBoardNameForm") return;
    event.preventDefault();
    communityNameSave();
  });
  window.addEventListener("online", () => {
    communityLeaderboardLoad();
    if (!communityName || !document.getElementById("settingsBoardName")) return;
    if (communityName.busy !== "saving") { communityName.note = ""; communityName.invalid = false; }
    communityNameLoad();
  });
  // Another tab signed out or in as someone else.
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === COMMUNITY_ACCOUNT_KEY) communityLeaderboardClear();
  });
}
