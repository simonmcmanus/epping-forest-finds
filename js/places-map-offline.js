// The whole 3D map saved on this phone, so that 3D navigation works with no signal (spec/spec-data-rendering.md "The 3D map saved
// for offline"). While navigation is switched on, what the caches lack of data/places-map/offline.json is asked of the service
// worker, a few files at a time, and Settings says how far that has got. What is in the caches is the state: there is no flag that
// could say a file is here when it is not. Loaded after nav-3d.js, before app.js.
const OFFLINE_3D_LIST = "./data/places-map/offline.json";
const OFFLINE_3D_WAIT_MS = 5000;
const OFFLINE_3D_AT_ONCE = 3;
// Kept free beyond what is to be saved, so that saving never fills a phone to the brim: the flat map's own data has to fit too.
const OFFLINE_3D_SPARE_BYTES = 10e6;
const OFFLINE_3D_ANSWER_MS = 90000;
// `phase`: "" until the caches have been looked in, then "missing", "ready", "failed" or "full". `asked`: Save now was pressed,
// which also saves over a connection that is slow or of unknown speed.
const offline3d = { phase: "", have: 0, total: 0, running: false, asked: false, timer: 0, look: 0 };
let offline3dSaid = null;

function offline3dWanted() { return !Native.isNative && typeof nav3dEnabled === "function" && nav3dEnabled(); }

// What is on the list for this width, the route data first: { url, bytes }.
async function offline3dList() {
  const answer = await fetch(OFFLINE_3D_LIST);
  if (!answer.ok) throw new Error("no list of the 3D map's files");
  const list = await answer.json();
  const stage = placesMapStage();
  const width = ((stage && stage.clientWidth) || window.innerWidth) < 800 ? "phone" : "wide";
  const absolute = (url) => new URL(url, document.baseURI).href;
  return [
    ...list.route.map((path) => ({ url: absolute(path), bytes: 0 })),
    ...Object.keys(list.engine).map((path) => ({ url: absolute(placesMapEngine()), bytes: list.engine[path] })),
    ...Object.entries({ ...list.shared, ...list[width] }).map(([path, bytes]) => ({ url: absolute(path), bytes })),
  ];
}

// Looks in the caches for every file: what is missing, and how much of the whole is here.
async function offline3dCheck() {
  const files = await offline3dList();
  const here = await Promise.all(files.map(({ url }) => caches.match(url)));
  const missing = files.filter((file, i) => !here[i]);
  offline3d.total = files.reduce((sum, { bytes }) => sum + bytes, 0);
  offline3d.have = offline3d.total - missing.reduce((sum, { bytes }) => sum + bytes, 0);
  return missing;
}

// Settings is looked at: what is true now.
async function offline3dLook() {
  if (offline3d.running) { offline3dShow(); return; }
  const look = ++offline3d.look;
  let phase = offline3d.phase;
  if (Native.isNative) phase = "ready";
  else {
    try {
      const missing = await offline3dCheck();
      phase = !missing.length ? "ready" : phase === "failed" || phase === "full" ? phase : "missing";
    } catch {
      // No list and no signal to get one: nothing of the 3D map is known to be here.
      phase = "missing";
    }
  }
  if (look !== offline3d.look || offline3d.running) return;
  offline3d.phase = phase;
  offline3dShow();
}

function offline3dGoodConnection() {
  const { connection } = navigator;
  if (connection && (connection.saveData || (connection.effectiveType && connection.effectiveType !== "4g"))) return false;
  return Boolean(connection && connection.effectiveType) || placesMapSignalGood();
}

const offline3dWorker = () => ("serviceWorker" in navigator ? navigator.serviceWorker.controller : null);
const offline3dCanGoOn = () => offline3dWanted() && navigator.onLine !== false && document.visibilityState === "visible" && Boolean(offline3dWorker());
// A 3D map on its way to the screen has the signal to itself.
const offline3dOpening = () => placesMap3d.loading || (typeof nav3dButtonState === "function" && nav3dButtonState() === "nav-wait");

// The service worker fetches the file into its cache and says how that went: { ok, full }.
function offline3dSave(url) {
  return new Promise((resolve) => {
    const worker = offline3dWorker();
    if (!worker) { resolve({ ok: false }); return; }
    const channel = new MessageChannel();
    const done = (answer) => { clearTimeout(late); channel.port1.close(); resolve(answer); };
    const late = setTimeout(() => done({ ok: false }), OFFLINE_3D_ANSWER_MS);
    channel.port1.onmessage = (event) => done(event.data || { ok: false });
    worker.postMessage({ type: "SAVE_FILE", url }, [channel.port2]);
  });
}

async function offline3dNoRoom(bytes) {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota - usage < bytes + OFFLINE_3D_SPARE_BYTES;
  } catch { return false; }
}

// One run: each missing file is asked for once. One that fails waits for the next run.
async function offline3dRun() {
  if (offline3d.running || !offline3dCanGoOn() || (!offline3d.asked && !offline3dGoodConnection())) { offline3dShow(); return; }
  offline3d.running = true;
  offline3d.look += 1;
  let failed = 0;
  let full = false;
  try {
    const queue = await offline3dCheck();
    full = queue.length > 0 && await offline3dNoRoom(offline3d.total - offline3d.have);
    if (queue.length && !full) {
      offline3d.phase = "missing";
      offline3dShow();
      requestPersistentStorage();
      await Promise.all(Array.from({ length: OFFLINE_3D_AT_ONCE }, async () => {
        while (queue.length && !full && offline3dCanGoOn()) {
          if (offline3dOpening()) { await new Promise((resolve) => setTimeout(resolve, 500)); continue; }
          const file = queue.shift();
          const answer = await offline3dSave(file.url);
          if (answer.ok) offline3d.have += file.bytes;
          else if (answer.full) full = true;
          // Lost with the signal, or with the page put away: that is no failure, and it goes on from there.
          else if (offline3dCanGoOn()) failed += 1;
          offline3dShow();
        }
      }));
    }
    const missing = await offline3dCheck();
    offline3d.phase = !missing.length ? "ready" : full ? "full" : failed ? "failed" : "missing";
  } catch {
    offline3d.phase = offline3dCanGoOn() ? "failed" : "missing";
  }
  offline3d.running = false;
  offline3dShow();
}

// A few seconds from now, once the app is at rest.
function offline3dSoon() {
  clearTimeout(offline3d.timer);
  offline3d.timer = 0;
  if (!offline3dWanted()) return;
  offline3d.timer = setTimeout(() => {
    offline3d.timer = 0;
    if (!state.dataLoaded || placesMapBusy() || offline3dOpening()) offline3dSoon();
    else offline3dRun();
  }, OFFLINE_3D_WAIT_MS);
}

// The line under the 3D navigation switch: { status, text, button }, or null while there is nothing to say yet.
function offline3dView() {
  if (offline3d.phase === "ready") return { status: "ready", text: "Ready offline" };
  if (offline3d.phase === "full") return { status: "full", text: "Not enough space on this phone to save it.", button: "Try again" };
  const percent = offline3d.total ? Math.min(99, Math.floor((offline3d.have / offline3d.total) * 100)) : 0;
  if (navigator.onLine === false) return offline3d.phase ? { status: "offline", text: `No connection. ${percent}% saved.` } : null;
  if (offline3d.running && offline3d.total) return { status: "saving", text: `Saving for offline, ${percent}%`, say: "Saving for offline" };
  if (offline3d.phase === "failed") return { status: "failed", text: "Couldn't finish saving.", button: "Try again" };
  if (offline3d.phase !== "missing") return null;
  const size = offline3d.total ? ` About ${Math.max(1, Math.round((offline3d.total - offline3d.have) / 1e6))} MB.` : "";
  return { status: "missing", text: `Not saved yet.${size}`, button: "Save now" };
}

function offline3dSettingHtml() {
  if (!Native.isNative && !("serviceWorker" in navigator)) return "";
  return `<div id="settingsOffline3d" class="settings-update settings-offline-3d"${nav3dPreferenceOn() ? "" : " hidden"}><p class="settings-description" id="settingsOffline3dText"></p><button class="button button-ghost button-small settings-btn" id="settingsOffline3dButton" type="button" style="visibility: hidden">Save now</button><span class="sr-only" role="status" id="settingsOffline3dSay"></span></div>`;
}

// Written in place: the line is not live, so a screen reader is not told every percent, only each change of state.
function offline3dShow() {
  const text = document.getElementById("settingsOffline3dText");
  const button = document.getElementById("settingsOffline3dButton");
  const view = offline3dView();
  if (!view) return;
  if (text && button) {
    text.textContent = view.text;
    text.dataset.status = view.status;
    button.textContent = view.button || button.textContent;
    const focused = document.activeElement === button;
    button.style.visibility = view.button ? "" : "hidden";
    // The button goes once it has been pressed: the focus stays by it, on the line that says what happened.
    if (focused && !view.button) { text.tabIndex = -1; text.focus({ preventScroll: true }); }
  }
  const say = document.getElementById("settingsOffline3dSay");
  if (say && offline3dSaid !== view.status) {
    if (offline3dSaid !== null) say.textContent = view.say || view.text;
    offline3dSaid = view.status;
  }
}

function bindOffline3dSetting() {
  const button = document.getElementById("settingsOffline3dButton");
  if (!button) return;
  offline3dSaid = null;
  button.addEventListener("click", () => {
    offline3d.asked = true;
    offline3d.phase = "missing";
    offline3dRun();
  });
  offline3dShow();
  if (nav3dPreferenceOn()) offline3dLook();
}

// The switch has been turned.
function offline3dSwitched(on) {
  const row = document.getElementById("settingsOffline3d");
  if (row) row.hidden = !on;
  if (!on) { clearTimeout(offline3d.timer); offline3d.asked = false; return; }
  offline3dLook();
  offline3dSoon();
}

function wirePlacesMapOffline() {
  if (Native.isNative) return;
  offline3dSoon();
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") offline3dSoon(); });
  window.addEventListener("online", () => { offline3dShow(); offline3dSoon(); });
  window.addEventListener("offline", offline3dShow);
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("controllerchange", offline3dSoon);
}
