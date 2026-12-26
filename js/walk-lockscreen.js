// A walk on the lock screen (spec/spec-native.md "Walk on the lock screen"): the sheet that asks, the row on the walk
// screen, and the merge of the check-ins the native side made while the phone was locked. Everything here does nothing unless
// Native.walkActivity exists (the iOS or Android app with its plugin) and the phone supports the card, so the website is
// unchanged. Loaded after walk-snapshot.js; wired by app.js (wireWalkLockScreen).

const WALK_LOCK_KEY = "ff-walk-lockscreen-v1";
// The native side ends the card after this long too (ForestWalkController.swift, WalkSession.java).
const WALK_LOCK_MAX_MS = 4 * 60 * 60 * 1000;
const WALK_LOCK_SHEET_ID = "walkLockSheet";
const WALK_LOCK_PROBLEMS = {
  denied: "Location is turned off for Epping Forest Finds. Turn it on in your phone's Settings.",
  precise: "Precise Location is off for Epping Forest Finds. Turn it on in your phone's Settings.",
  // Android has no Live Activities: there the card is a notification.
  failed: `Couldn't start. Check that ${typeof Native !== "undefined" && Native.platform === "android" ? "notifications" : "Live Activities"} are on for Epping Forest Finds in your phone's Settings.`,
};

let walkLockSupported = false;
let walkLockProblem = null; // { walkId, reason }: why the last "turn on" did not take
let walkLockSentKey = "";
let walkLockQueue = Promise.resolve();

// The words for a start the phone refused, by the code it gave.
function walkLockReason(error) {
  return error && WALK_LOCK_PROBLEMS[error.code] ? error.code : "failed";
}

function walkLockPlugin() {
  return typeof Native !== "undefined" && Native.walkActivity ? Native.walkActivity : null;
}

// { choice: "on" | "off" | null, following: { walkId, since } | null, ended: { walkId: stops reached } }. The choice is the
// answer to the sheet, asked once.
function walkLockStored() {
  try {
    const value = JSON.parse(localStorage.getItem(WALK_LOCK_KEY) || "null");
    const following = value && value.following && typeof value.following.walkId === "string" && Number.isFinite(value.following.since) ? value.following : null;
    const ended = value && value.ended && typeof value.ended === "object" ? value.ended : {};
    return { choice: value && (value.choice === "on" || value.choice === "off") ? value.choice : null, following, ended };
  } catch {
    return { choice: null, following: null, ended: {} };
  }
}

function walkLockStore(changes) {
  try { localStorage.setItem(WALK_LOCK_KEY, JSON.stringify({ ...walkLockStored(), ...changes })); } catch {}
}

// A walk ended from its card is not under way for the widget (js/widget-state.js) until another stop is reached or it is
// started again. `reached` is how many stops it had; null takes the mark away.
function walkLockMarkEnded(walkId, reached = ((readWalkProgress()[walkId] || {}).reached || []).length) {
  if (!walkLockPlugin()) return; // the website has no card to end, so it stores nothing
  const ended = { ...walkLockStored().ended };
  if (reached === null) delete ended[walkId]; else ended[walkId] = reached;
  walkLockStore({ ended });
  if (typeof widgetStateChanged === "function") widgetStateChanged();
}

// A walk with a journey of its own to follow. A trail walk is one start marker, which a check-in would complete at once.
function walkLockAvailable(walk) {
  return walkLockSupported && Boolean(walk) && !walk.routeKind && Boolean(walkLockPlugin());
}

function walkLockFollowing(walk) {
  const { following } = walkLockStored();
  return Boolean(following && following.walkId === walk.id && Date.now() - following.since < WALK_LOCK_MAX_MS);
}

/** The row on the walk screen; "" on the website, where the feature does not exist. */
function walkLockRowHtml(walk) {
  if (!walkLockAvailable(walk) || walkProgressOf(walk).status === "complete") return "";
  const on = walkLockFollowing(walk);
  const problem = !on && walkLockProblem && walkLockProblem.walkId === walk.id ? WALK_LOCK_PROBLEMS[walkLockProblem.reason] : "";
  return `<div class="settings-switch walk-lock-row"><span><strong>On your lock screen</strong>` +
    `<span class="settings-description">${escapeHtml(problem || "Location stays on while locked")}</span>` +
    `${problem ? lockSettingsButtonHtml(problem) : ""}</span>` +
    `<button class="button button-ghost" type="button" data-walk-lock-toggle>${on ? "Turn off" : "Turn on"}</button></div>`;
}

// The redraw keeps focus on the control that had it. After the question opened from the row (`pressed`) nothing in the sheet
// body has it, so it goes to the row's button.
function walkLockRedraw(pressed = false) {
  if (!walkScreen()) return;
  renderWalkScreen({ inPlace: true });
  const button = pressed && els.inspectorBody.querySelector("[data-walk-lock-toggle]");
  if (button) button.focus({ preventScroll: true });
}

// Android's home screen widget keeps the phone's last position while a card is up, so the questions there say so.
function lockScreenPrivacyText(text, android = text) {
  if (typeof Native === "undefined" || Native.platform !== "android") return text;
  return `${android} If you use the home screen widget, it keeps your last position.`;
}

// The one-time question both lock-screen cards ask (this walk's and the nearby one): yes, or Not now / close.
function openLockScreenSheet({ id, title: titleText, body: bodyText, small: smallText }, answer) {
  if (document.getElementById(id)) return;
  const titleId = `${id}Title`;
  const bodyId = `${id}Body`;
  const { overlay, card, close } = uiModalCard({ id, overlayClass: "walk-lock-overlay", cardClass: "walk-lock-card", labelledBy: titleId, describedBy: bodyId });
  const content = uiEl("div", "onboarding-content");
  const title = uiEl("h2", "onboarding-step-title", { id: titleId });
  title.textContent = titleText;
  const body = uiEl("p", "badge-moment-body", { id: bodyId });
  body.textContent = bodyText;
  const small = uiEl("p", "onboarding-hint");
  small.textContent = smallText;
  content.append(title, body, small);
  const actions = uiEl("div", "onboarding-actions");
  const yes = uiEl("button", "button", { type: "button" });
  yes.textContent = "Show on lock screen";
  const no = uiEl("button", "button button-ghost", { type: "button" });
  no.textContent = "Not now";
  actions.append(yes, no);
  card.append(close, content, actions);
  overlay.append(card);
  const finish = (accepted) => {
    modal.close();
    answer(accepted);
  };
  const modal = uiModalBehaviour(overlay, { dismiss: () => finish(false), home: () => yes });
  yes.addEventListener("click", () => finish(true));
  no.addEventListener("click", () => finish(false));
  close.addEventListener("click", () => finish(false));
  modal.open();
  yes.focus();
}

function openWalkLockSheet(answer) {
  openLockScreenSheet({
    id: WALK_LOCK_SHEET_ID,
    title: "Follow this walk on your lock screen?",
    body: "See your next stop, how far it is and your coins while your phone is locked.",
    // Android's card never sends the position, and its home screen widget keeps the last one.
    small: lockScreenPrivacyText(
      "While your phone is locked, your location is used only on your phone. It isn't saved, and is sent only if you verify a tree.",
      "While your phone is locked, your location is used only on your phone. The card doesn't send it.",
    ),
  }, answer);
}

// Asks once, then starts following if the answer is yes. `then` runs either way: declining never blocks the walk.
function walkLockAsk(walk, then = () => {}) {
  openWalkLockSheet((accepted) => {
    walkLockStore({ choice: accepted ? "on" : "off" });
    if (accepted) walkLockFollow(walk);
    then();
  });
}

/** Start the walk / Continue: `proceed` is what the button did before. */
function walkLockStartWalk(proceed) {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (screen) walkLockMarkEnded(screen.walkId, null);
  if (!walkLockAvailable(walk)) { proceed(); return; }
  const { choice } = walkLockStored();
  if (choice === null) { walkLockAsk(walk, proceed); return; }
  if (choice === "on") walkLockFollow(walk);
  proceed();
}

/** The row's button. */
function walkLockToggle() {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walkLockAvailable(walk)) return;
  if (walkLockFollowing(walk)) {
    walkLockStore({ choice: "off" });
    // What was checked in while locked is kept before the native side forgets it.
    walkLockMerge().then(() => walkLockStop()).then(() => walkLockRedraw());
    return;
  }
  walkLockMarkEnded(walk.id, null);
  if (walkLockStored().choice === null) { walkLockAsk(walk, () => walkLockRedraw(true)); return; }
  walkLockStore({ choice: "on" });
  walkLockFollow(walk);
  walkLockRedraw();
}

function walkLockStop() {
  walkLockStore({ following: null });
  walkLockSentKey = "";
  const plugin = walkLockPlugin();
  return plugin ? Promise.resolve(plugin.stop()).catch(() => {}) : Promise.resolve();
}

// A followed walk's card also has the closest other find, so the phone is handed the list and any picked place.
function walkLockHandOver() {
  if (typeof nearbyLockWatch !== "function") return;
  nearbyLockWatch();
  nearbyLockSync();
  destinationLockSync();
}

/** "Start again": the activity goes, and nothing it checked in can tick the fresh attempt. */
function walkLockRestart(walkId) {
  walkLockMarkEnded(walkId, null);
  const { following } = walkLockStored();
  if (!walkLockPlugin() || (following && following.walkId !== walkId)) return;
  walkLockStop();
}

// Starts (or resumes) following a walk. Starts and merges share one queue, so a merge never asks about an attempt the native
// side has not been given yet.
function walkLockFollow(walk) {
  const { following } = walkLockStored();
  const same = Boolean(following && following.walkId === walk.id && walkLockFollowing(walk));
  const next = { walkId: walk.id, since: same ? following.since : Date.now() };
  // One card at a time: a walk replaces the nearby card.
  if (typeof nearbyLockReplaced === "function") nearbyLockReplaced();
  const switching = Boolean(following) && !same;
  walkLockProblem = null;
  walkLockSentKey = "";
  // Another walk's check-ins are merged before the native side moves on to this one.
  if (switching) walkLockMerge();
  else walkLockStore({ following: next });
  walkLockQueue = walkLockQueue.then(async () => {
    if (switching) { walkLockStore({ following: next }); walkLockRedraw(); }
    // Turned off or restarted before its turn came.
    const current = walkLockStored().following;
    if (!current || current.since !== next.since) return;
    await walkLockPlugin().start({ snapshot: walkSnapshotFor(walk), session: next.since, metresPerMinute: walkingDistanceToMetres(1) });
    walkLockHandOver();
  }).catch(async (error) => {
    await walkLockAbandon([following, next]);
    walkLockProblem = { walkId: walk.id, reason: walkLockReason(error) };
    walkLockRedraw();
  });
  return walkLockQueue;
}

// A start that failed can leave the walk followed before it running, location included: keep what it checked in, then stop it.
async function walkLockAbandon(attempts) {
  try {
    const native = await walkLockPlugin().getState();
    const attempt = attempts.find((item) => item && native.session === item.since && native.walkId === item.walkId);
    const walk = attempt && loadedWalkById(attempt.walkId);
    if (walk) walkLockApply(walk, walkLockCheckIns(native, attempt));
  } catch {}
  // A newer attempt queued behind this one stays followed.
  const current = walkLockStored().following;
  const newer = current && current.since !== attempts[1].since;
  await walkLockStop();
  if (newer) walkLockStore({ following: current });
}

// The check-ins of this attempt, oldest first.
function walkLockCheckIns(native, attempt) {
  const list = Array.isArray(native.checkIns) ? native.checkIns : [];
  return list.filter((item) => item && item.at >= attempt.since).sort((a, b) => a.at - b.at);
}

/** Sends the native side what changed (a stop reached by tap, a verified tree, the finish). Cheap to call after any redraw. */
function walkLockSync() {
  const plugin = walkLockPlugin();
  const { following } = plugin ? walkLockStored() : { following: null };
  if (!following) return;
  if (Date.now() - following.since >= WALK_LOCK_MAX_MS) return; // the merge picks up its check-ins, then lets it go
  const walk = loadedWalkById(following.walkId);
  // Without the checkpoints the list would be short of its trees: keep what the native side has.
  if (!walk || !walkCheckpointsData) return;
  const snapshot = walkSnapshotFor(walk);
  const key = JSON.stringify({ ...snapshot, updatedAt: 0, session: following.since });
  if (key === walkLockSentKey) return;
  walkLockSentKey = key;
  Promise.resolve(plugin.update({ snapshot, session: following.since })).catch(() => { walkLockSentKey = ""; });
  // Finished: the native side shows it, stops location and takes the card away after 15 minutes.
  if (snapshot.completedAt) walkLockStore({ following: null });
}

// Writes one walk's native check-ins into the same stores a tap writes, with the same first-party walk events. Reaching
// something twice changes nothing.
function walkLockApply(walk, checkIns) {
  let changed = false;
  let finished = false;
  for (const checkIn of checkIns) {
    if (checkIn.kind === "stop") {
      if (!Number.isInteger(checkIn.index) || checkIn.index < 0 || checkIn.index >= walk.stops.length) continue;
      if (walkProgressOf(walk).reached.includes(checkIn.index)) continue;
      const result = walkRecordStop(walk, checkIn.index);
      if (result.failed) continue;
      changed = true;
      finished = finished || result.finished;
    } else if (checkIn.kind === "checkpoint" && Number.isInteger(checkIn.index)) {
      const all = readWalkCheckpoints();
      const id = `${walk.id}#${checkIn.index}`;
      const reached = all[walk.id] || [];
      if (reached.includes(id)) continue;
      all[walk.id] = reached.concat(id);
      changed = writeWalkCheckpoints(all) || changed;
    }
  }
  return { changed, finished };
}

async function walkLockMergeOnce() {
  const plugin = walkLockPlugin();
  const { following } = plugin ? walkLockStored() : { following: null };
  if (!following) return;
  const native = await plugin.getState();
  const walk = loadedWalkById(following.walkId);
  const current = walkLockStored().following;
  // Restarted or turned off while the answer was on its way, or the walks are not loaded yet.
  if (!walk || !current || current.since !== following.since || current.walkId !== following.walkId) return;
  const ours = native && native.session === following.since && native.walkId === following.walkId;
  const checkIns = ours ? walkLockCheckIns(native, following) : [];
  const { changed, finished } = walkLockApply(walk, checkIns);
  const active = ours && native.active && Date.now() - following.since < WALK_LOCK_MAX_MS;
  if (!active) walkLockStore({ following: null });
  // The app was closed and reopened: location is not running any more, so start it again for the same attempt.
  else if (!native.running) walkLockFollow(walk);
  const screen = walkScreen();
  if (finished && screen && screen.walkId === walk.id) setWalkView({ complete: true });
  else if (changed || !active) walkLockRedraw();
  if (finished) finishCompletedWalkRecording(walk);
  if (active) {
    walkLockSync();
    walkLockHandOver();
  }
}

/** One merge at a time. */
function walkLockMerge() {
  walkLockQueue = walkLockQueue.then(walkLockMergeOnce).catch(() => {});
  return walkLockQueue;
}

// Walks and their checkpoints load after boot; wait for them (bounded) before merging or opening a walk from a link.
function walkLockWhenReady(then, attempts = 240) {
  const ready = typeof routerBooting !== "undefined" && !routerBooting && loadedWalks();
  if (ready) ensureWalkCheckpointsLoaded();
  if (ready && walkCheckpointsData) { then(); return; }
  if (attempts > 0) setTimeout(() => walkLockWhenReady(then, attempts - 1), 250);
}

// "End walk" on the card: the walk leaves the lock screen (its progress and any health recording stay), the app shows
// Nearby and the nearby card comes back if they are turned on. A link for a walk that is not followed only shows Nearby.
function walkLockEnd(walkId) {
  // Read before the launch merge, which can let the walk go.
  const followed = walkLockStored().following;
  const wasFollowed = Boolean(followed && followed.walkId === walkId);
  walkLockMarkEnded(walkId);
  walkLockWhenReady(() => {
    if (!wasFollowed) { walkLockShowNearby(); return; }
    // Merged first, so nothing checked in while locked is lost; then after any start the merge queued.
    walkLockMerge().then(() => walkLockQueue).then(async () => {
      const { following } = walkLockStored();
      // Another walk was started in the meantime.
      if (following && following.walkId !== walkId) return;
      await walkLockStop();
      // Again, counting what was checked in while locked.
      walkLockMarkEnded(walkId);
      walkLockShowNearby();
      if (typeof nearbyLockResume === "function") nearbyLockResume();
    }).catch(() => {});
  });
}

// A card tap shows a page, so what would sit on top of it is closed first, as a tapped tree alert closes it.
function walkLockClearThen(show) {
  if (typeof entranceFinish === "function") entranceFinish();
  document.querySelector(".badge-moment-overlay .onboarding-close")?.click();
  if (typeof treeAlertsClearOverlays === "function" && treeAlertsClearOverlays()) {
    window.addEventListener("popstate", () => walkLockClearThen(show), { once: true });
    return;
  }
  show();
}

function walkLockShowNearby() {
  walkLockClearThen(() => handleOpenPath(NEARBY_PATH));
}

// The card was tapped: the app opens at that stop or tree, or ends what the card shows.
function walkLockOpen({ walkId, treeKey, endWalk, endNearby, endDestination, stopIndex = null, checkpoint = null }) {
  // "Stop" / "Done" on a picked place's card: the app leaves the place, and the card drops back.
  if (endDestination) { walkLockShowNearby(); return; }
  if (endNearby) { nearbyLockEnd(); walkLockShowNearby(); return; }
  if (endWalk) { walkLockEnd(walkId); return; }
  if (treeKey) { walkLockClearThen(() => nearbyLockOpenTree(treeKey)); return; }
  walkLockWhenReady(() => walkLockMerge().then(() => walkLockClearThen(() => openWalk(walkId, { stopIndex, checkpoint }))));
}

function wireWalkLockScreen() {
  const plugin = walkLockPlugin();
  if (!plugin) return;
  Promise.resolve(plugin.isSupported()).then((answer) => {
    walkLockSupported = Boolean(answer && answer.supported);
    if (!walkLockSupported) return;
    walkLockWhenReady(() => { walkLockRedraw(); walkLockMerge(); });
    plugin.onCheckIn(() => walkLockMerge());
    document.addEventListener("click", (event) => {
      if (event.target.closest?.("[data-lock-settings]")) Promise.resolve(plugin.openSettings()).catch(() => {});
    });
    plugin.onOpen(walkLockOpen);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") walkLockMerge(); });
  }).catch(() => {});
}
