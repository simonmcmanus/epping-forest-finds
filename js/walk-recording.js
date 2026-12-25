// Recording a walk for Apple Health, on the walk screen (spec/spec-data-rendering.md "Recording a walk for Apple Health").
// Everything here is empty unless Native.walkRecorder exists and says Apple Health is available (an iOS build), so the screen's
// markup is otherwise untouched. The recorder itself holds the walk (js/native.js); this keeps only its last answer.
// Loaded before js/walk-screen.js; js/app.js calls wireWalkRecording().

const WALK_RECORDING_POLL_MS = 5000;
const walkRecording = {
  recorder: null, // set once the device says it can record
  status: { state: "idle" },
  busy: false,
  problem: null, // why the last save failed: "denied", "unavailable" or "failed"
  timer: null,
};

function wireWalkRecording() {
  const recorder = typeof Native !== "undefined" ? Native.walkRecorder : null;
  if (!recorder) return;
  recorder.available().then(async ({ available }) => {
    if (!available) return;
    const status = await recorder.status();
    walkRecording.recorder = recorder;
    setWalkRecordingStatus(status);
    if (walkScreen()) renderWalkScreen({ inPlace: true });
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) pollWalkRecording(); });
}

function setWalkRecordingStatus(status) {
  walkRecording.status = status || { state: "idle" };
  const recording = walkRecording.status.state === "recording";
  if (recording && !walkRecording.timer) walkRecording.timer = setInterval(pollWalkRecording, WALK_RECORDING_POLL_MS);
  if (!recording && walkRecording.timer) {
    clearInterval(walkRecording.timer);
    walkRecording.timer = null;
  }
}

async function pollWalkRecording() {
  const { recorder } = walkRecording;
  if (!recorder || walkRecording.busy || walkRecording.status.state !== "recording" || document.hidden) return;
  const status = await recorder.status();
  // "idle" is also what a failed call answers, and only our own Don't save ends a walk, so it never takes the row away.
  if (walkRecording.busy || walkRecording.status.state !== "recording" || status.state === "idle") return;
  setWalkRecordingStatus(status);
  if (status.state !== "recording") {
    if (walkScreen()) renderWalkScreen({ inPlace: true });
    return;
  }
  // Only the words change: the panel is not rebuilt and focus stays where it is.
  const words = document.querySelector("[data-walk-record-words]");
  const text = walkRecordingChipText();
  if (words && words.textContent !== text) words.textContent = text;
}

function walkRecordingDistanceText(metres) {
  const value = Number.isFinite(metres) ? metres : 0;
  // Non-breaking spaces keep each number with its unit when the chip wraps.
  return Math.round(value) < 1000 ? `${Math.round(value)}\u00a0m` : `${(value / 1000).toFixed(1)}\u00a0km`;
}

function walkRecordingTimeText(seconds) {
  const minutes = Math.floor((Number.isFinite(seconds) ? seconds : 0) / 60);
  return minutes < 60 ? `${minutes}\u00a0min` : `${Math.floor(minutes / 60)}\u00a0h\u00a0${minutes % 60}\u00a0min`;
}

function walkRecordingChipText() {
  const { status } = walkRecording;
  const screen = walkScreen();
  // On another walk's screen the row names the walk being recorded.
  const title = screen && screen.walkId !== status.walkId ? (loadedWalkById(status.walkId)?.title || status.title) : "";
  return ["Recording", title, walkRecordingDistanceText(status.distanceMetres), walkRecordingTimeText(status.durationSeconds)].filter(Boolean).join(" \u00b7 ");
}

const WALK_RECORDING_FINISH_FAILED = "Couldn't finish the recording. Try again.";

// The "Recording" chip and Finish button; "" when nothing is being recorded.
function walkRecordingRowHtml() {
  if (!walkRecording.recorder || walkRecording.status.state !== "recording") return "";
  return `<div class="walk-record-row"><span class="walk-chip walk-chip--ready"><span aria-hidden="true">\u25cf</span><span data-walk-record-words>${escapeHtml(walkRecordingChipText())}</span></span>` +
    `<button class="button button-ghost button-small" type="button" data-walk-record-finish>Finish</button></div>` +
    (walkScreen()?.finishFailed ? `<p class="walk-complete-sub">${escapeHtml(WALK_RECORDING_FINISH_FAILED)}</p>` : "");
}

// Under "Start the walk" on the overview: the button that records too, or the row while a walk is already being recorded.
function walkRecordingOverviewHtml(walk, screen) {
  const row = walkRecordingRowHtml();
  if (row) return row;
  const state = walkRecording.status.state;
  // An unsaved finished walk is never offered a new recording: starting one would replace it.
  if (!walkRecording.recorder || state === "finished" || walkProgressOf(walk).status === "complete") return "";
  return `<div class="walk-actions walk-record-actions"><button class="button button-ghost walk-btn" type="button" data-walk-record-start>Start and record for Apple Health</button></div>` +
    (screen.recordMessage ? `<p class="walk-complete-sub">${escapeHtml(screen.recordMessage)}</p>` : "");
}

function walkRecordingTile(value, label, modifier = "") {
  return `<div class="walk-complete-tile${modifier}"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(label)}</span></div>`;
}

const WALK_RECORDING_PROBLEMS = {
  denied: ["Apple Health is off for this app", "Allow it in Settings \u203a Health \u203a Data Access & Devices."],
  failed: ["Couldn't save to Apple Health", "Your walk is still here. Try again."],
};

// What the walk-complete card shows for this walk's recording (walkCompleteMarkup's `recorded`), or null.
function walkRecordingResult(walk, screen) {
  if (!walkRecording.recorder) return null;
  const { status, problem } = walkRecording;
  const saved = screen.recordSaved;
  const unsaved = status.state === "finished" && status.walkId === walk.id;
  if (!saved && !unsaved) return null;
  const figures = saved || status;
  const tiles = `<div class="walk-complete-tiles">${walkRecordingTile(walkRecordingDistanceText(figures.distanceMetres), "distance")}${walkRecordingTile(walkRecordingTimeText(figures.durationSeconds), "time")}</div>`;
  const resultTile = ([title, words], modifier) => `<div class="walk-complete-tiles walk-record-result">${walkRecordingTile(title, words, modifier)}</div>`;
  if (saved) return { html: tiles + resultTile(["\u2713 Saved to Apple Health", saved.route ? "See it in the Fitness app, with your route." : "Saved without the route."]) };
  const note = problem
    ? resultTile(WALK_RECORDING_PROBLEMS[problem] || WALK_RECORDING_PROBLEMS.failed, " is-warning")
    : `<p class="walk-complete-sub">Your route stays on your iPhone.</p>`;
  return {
    html: tiles + note,
    actionsHtml: `<button class="button button-ghost walk-btn" type="button" data-walk-record-discard>Don't save</button>` +
      `<button class="button walk-btn walk-btn-primary" type="button" data-walk-record-save>${problem ? "Try again" : "Save to Apple Health"}</button>`,
  };
}

function announceWalkRecording(text) {
  const live = document.getElementById("walkLive");
  if (live) live.textContent = text;
}

// One recorder call at a time, so a double tap never starts, finishes or saves twice.
async function withWalkRecorder(work) {
  if (!walkRecording.recorder || walkRecording.busy) return;
  walkRecording.busy = true;
  try { await work(walkRecording.recorder); } finally { walkRecording.busy = false; }
}

function startWalkRecording() {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk) return;
  withWalkRecorder(async (recorder) => {
    const adopt = (status) => {
      if (status.state !== "recording" && status.state !== "finished") return false;
      setWalkRecordingStatus(status);
      if (walkScreen()) renderWalkScreen({ inPlace: true });
      return true;
    };
    // Starting replaces a finished, unsaved walk, so ask first.
    if (adopt(await recorder.status())) return;
    const result = await recorder.start({ walkId: walk.id, title: walk.title });
    if (result.started) {
      walkRecording.problem = null;
      delete screen.recordMessage;
      setWalkRecordingStatus({ state: "recording", walkId: walk.id, title: walk.title, distanceMetres: 0, durationSeconds: 0 });
      // Then exactly what "Start the walk" does, unless the reader has left this screen meanwhile.
      if (walkScreen() === screen && !Number.isInteger(screen.stopIndex)) walkLockStartWalk(() => walkNextStop({ startDirections: true }));
      else if (walkScreen()) renderWalkScreen({ inPlace: true });
      announceWalkRecording("Recording started.");
      return;
    }
    if (adopt(await recorder.status()) || walkScreen() !== screen) return;
    screen.recordMessage = result.reason === "location"
      ? "Turn on Location with Precise Location in Settings to record this walk."
      : "Couldn't start recording. Try again.";
    renderWalkScreen({ inPlace: true });
    announceWalkRecording(screen.recordMessage);
  });
}

function finishWalkRecording() {
  withWalkRecorder(async (recorder) => {
    const result = await recorder.finish();
    if (result.state !== "finished") {
      const open = walkScreen();
      if (!open) return;
      open.finishFailed = true;
      renderWalkScreen({ inPlace: true });
      announceWalkRecording(WALK_RECORDING_FINISH_FAILED);
      return;
    }
    walkRecording.problem = null;
    setWalkRecordingStatus(result);
    const screen = walkScreen();
    if (!screen) return;
    if (screen.walkId !== result.walkId) openWalk(result.walkId, { complete: true });
    else setWalkView({ complete: true });
    announceWalkRecording(`Walk recorded. ${walkRecordingDistanceText(result.distanceMetres)}, ${walkRecordingTimeText(result.durationSeconds)}.`);
  });
}

// The last check-in finishes the recording of the walk it completes.
function settleWalkRecording(walk, screen) {
  const { status } = walkRecording;
  // Not again after a failure: the render that shows it comes back here.
  if (screen.complete && !screen.finishFailed && status.state === "recording" && status.walkId === walk.id && walkProgressOf(walk).status === "complete") finishWalkRecording();
}

// A walk completed by a check-in (lock screen or Watch) while another screen is open: no render of it will come to settle it.
function finishCompletedWalkRecording(walk) {
  const { status } = walkRecording;
  const screen = walkScreen();
  if (status.state !== "recording" || status.walkId !== walk.id || walkProgressOf(walk).status !== "complete") return;
  if (screen && screen.walkId === walk.id && screen.complete) return;
  withWalkRecorder(async (recorder) => {
    const result = await recorder.finish();
    if (result.state !== "finished") return;
    walkRecording.problem = null;
    setWalkRecordingStatus(result);
    if (walkScreen()) renderWalkScreen({ inPlace: true });
  });
}

function saveWalkRecording() {
  const screen = walkScreen();
  if (!screen) return;
  withWalkRecorder(async (recorder) => {
    const figures = walkRecording.status;
    const result = await recorder.save();
    let said;
    if (result.saved) {
      walkRecording.problem = null;
      setWalkRecordingStatus({ state: "idle" });
      // Held on this view of the walk only: leaving it forgets it.
      screen.recordSaved = { route: result.route !== false, distanceMetres: figures.distanceMetres, durationSeconds: figures.durationSeconds };
      said = "Saved to Apple Health.";
    } else {
      walkRecording.problem = result.reason === "denied" ? "denied" : "failed";
      said = WALK_RECORDING_PROBLEMS[walkRecording.problem].join(". ");
    }
    if (walkScreen() !== screen) return;
    renderWalkScreen({ inPlace: true });
    focusWalkScreen();
    announceWalkRecording(said);
  });
}

function discardWalkRecording() {
  withWalkRecorder(async (recorder) => {
    await recorder.discard();
    walkRecording.problem = null;
    setWalkRecordingStatus({ state: "idle" });
    const screen = walkScreen();
    const walk = screen && loadedWalkById(screen.walkId);
    if (!walk) return;
    // A walk finished early goes back to its overview; a completed one keeps its "Walk complete" card.
    setWalkView({ complete: walkProgressOf(walk).status === "complete" });
    announceWalkRecording("Recording not saved.");
  });
}

function handleWalkRecordingClick(target) {
  const actions = [["[data-walk-record-start]", startWalkRecording], ["[data-walk-record-finish]", finishWalkRecording], ["[data-walk-record-save]", saveWalkRecording], ["[data-walk-record-discard]", discardWalkRecording]];
  const match = actions.find(([selector]) => target.closest(selector));
  if (match) match[1]();
  return Boolean(match);
}
