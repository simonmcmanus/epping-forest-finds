// The 3D map saved on this phone (spec/spec-data-rendering.md "The 3D map saved for offline"), in two sets listed in
// data/places-map/offline.json. The base set, so that moving about the map does not wait for the signal, is saved for everyone
// whose 3D view is on, and says nothing. The whole map, so that 3D navigation works with no signal, is saved for those who have
// switched navigation on by hand or asked for it with Save now (it is on for everyone without that), and Settings says how far
// that has got. What the caches lack is asked of the service worker, a few files at a time. What is in the caches is the state. A
// mark in localStorage (PLACES_MAP_SAVED_KEY, js/places-town-still.js) repeats what was last found there, for the page's first
// moments, when the caches cannot be asked. Loaded after nav-3d.js, before app.js.
const OFFLINE_3D_LIST = "./data/places-map/offline.json";
const OFFLINE_3D_WAIT_MS = 5000;
const OFFLINE_3D_AT_ONCE = 3;
// Kept free beyond what is to be saved: a data release copies the flat map's data whole, about 50 MB, and that goes first.
const OFFLINE_3D_SPARE_BYTES = 60e6;
// This many failures with nothing saved between them end a run: the signal is not up to it.
const OFFLINE_3D_FAILURES = 3;
const OFFLINE_3D_WORKER_MS = 10000;
const OFFLINE_3D_ANSWER_MS = 90000;
// The base run waits this long after the 3D map was last seen moving.
const OFFLINE_3D_QUIET_MS = 1000;
// How long nothing is saved once an update has been told to take over, should it not.
const OFFLINE_3D_HOLD_MS = 15000;
// `saving`: files are being asked for. `phase`: "" until the caches have been looked in, then "missing", "ready", "failed" or "full". `asked`: Save now was pressed,
// which also saves over a connection that is slow or of unknown speed. All of these are the whole map's. `basing`: the base set is
// being saved. `coming`: by address, what the worker has been asked for and has not yet answered. `baseDone`: the base set was
// found complete, for this width; `baseFull`: there was no room for it in this visit. `unsure`: a save did not start because the
// signal was not known to be good. `held`: an update is about to take over. `movedAt`: when the map was last seen moving.
const offline3d = { phase: "", have: 0, total: 0, running: false, saving: false, asked: false, timer: 0, look: 0, basing: false, coming: new Map(), baseDone: "", baseFull: false, unsure: false, held: false, movedAt: -Infinity };
let offline3dSaid = null;

// By itself, only where 3D navigation has been switched on by hand and the 3D map works. Asked for with the button, also after the map has failed
// in this visit: what it lacked may be what is saved now.
function offline3dWanted() {
  if (Native.isNative || typeof nav3dEnabled !== "function") return false;
  return offline3d.asked ? nav3dPreferenceOn() && map3dPreferenceOn() && placesMapCouldSave() : nav3dChosen() && nav3dEnabled();
}

// The base set: wherever the 3D map is what this device shows and the whole of it is not being saved, or does not fit.
function offline3dBaseWanted() { return !Native.isNative && typeof placesMapShows === "function" && placesMapShows() && (!offline3dWanted() || offline3d.phase === "full"); }

async function offline3dReadList() {
  const answer = await fetch(OFFLINE_3D_LIST);
  if (!answer.ok) throw new Error("no list of the 3D map's files");
  // One an update could not ask about may lack the new release's files, so it cannot say that all of them are here.
  if (answer.headers.get("X-Forest-Finds-Old")) throw new Error("the list of the 3D map's files is from before an update");
  return answer.json();
}

const offline3dUrl = (path) => new URL(path, document.baseURI).href;
const offline3dEngine = (list) => Object.values(list.engine).map((bytes) => ({ url: offline3dUrl(placesMapEngine()), bytes, code: true }));

// The whole map, the route data first: { url, bytes }, and `code` for the engine, which is kept with the app's code.
async function offline3dList() {
  const list = await offline3dReadList();
  return [
    ...list.route.map((path) => ({ url: offline3dUrl(path), bytes: 0 })),
    ...offline3dEngine(list),
    ...Object.entries(list.files).map(([path, bytes]) => ({ url: offline3dUrl(path), bytes })),
  ];
}

// The base set, the engine first, then the towns' files, those of the towns in view before the others.
async function offline3dBaseList() {
  const list = await offline3dReadList();
  const near = (typeof placesMapTownsInView === "function" ? placesMapTownsInView() : []).map((slug) => `/towns/${slug}.bin`);
  const rank = (path) => { const at = near.findIndex((end) => path.endsWith(end)); return at < 0 ? near.length : at; };
  const paths = [...list.base.all, ...list.base[placesMapLandWidth()]].sort((a, b) => rank(a) - rank(b));
  return [...offline3dEngine(list), ...paths.map((path) => ({ url: offline3dUrl(path), bytes: list.files[path], path }))]
    .map((file) => ({ ...file, base: true }));
}

// The worker's cache of this release. The local server marks its names "dev-", and not always the page's version.
async function offline3dCacheName(kind, version) {
  const own = new RegExp(`^forest-finds-${kind}-(dev-)?${version.replace(/^dev-/, "")}$`);
  return (await caches.keys()).find((name) => own.test(name));
}

// Whether the file is where the service worker would answer this release's page from, and as new as it can tell. The engine
// of the whole map is also to have been saved as such (the worker's mark), which is what carries it through an update while saving
// data.
async function offline3dHeld({ url, code, base }) {
  const cacheName = await offline3dCacheName(code ? "app" : "data", code ? APP_CACHE_VERSION : DATA_CACHE_VERSION);
  const kept = cacheName && await caches.match(url, { cacheName });
  if (!kept || kept.headers.get("X-Forest-Finds-Old")) return false;
  return !code || base || Boolean(await caches.match(new URL("./__places-saved", document.baseURI).href, { cacheName }));
}

// Looks in the caches for every file: what is missing, and how much of the whole is here.
async function offline3dCheck() {
  const files = await offline3dList();
  const held = await Promise.all(files.map(offline3dHeld));
  const missing = files.filter((file, i) => !held[i]);
  offline3d.total = files.reduce((sum, { bytes }) => sum + bytes, 0);
  offline3d.have = offline3d.total - missing.reduce((sum, { bytes }) => sum + bytes, 0);
  return missing;
}

// Marks the device as having the 3D map, so that a slow connection does not switch it off, while the base set (all of which the
// whole map has too) is in this release's caches. A copy that an update marked as old counts: it is what is used on a slow
// connection and with none.
async function offline3dMark() {
  if (Native.isNative) return;
  let here = false;
  try {
    const answer = await fetch(OFFLINE_3D_LIST);
    const list = await answer.json();
    const paths = [...list.base.all, ...list.base[placesMapLandWidth()]];
    const files = [...offline3dEngine(list), ...paths.map((path) => ({ url: offline3dUrl(path) }))];
    const held = await Promise.all(files.map(async ({ url, code }) => {
      const cacheName = await offline3dCacheName(code ? "app" : "data", code ? APP_CACHE_VERSION : DATA_CACHE_VERSION);
      return Boolean(cacheName && await caches.match(url, { cacheName }));
    }));
    here = map3dPreferenceOn() && held.every(Boolean);
  } catch {
    // With no list, nothing is known to be here.
  }
  try {
    if (here) localStorage.setItem(PLACES_MAP_SAVED_KEY, APP_CACHE_VERSION);
    else localStorage.removeItem(PLACES_MAP_SAVED_KEY);
  } catch {}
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
      offline3d.total = offline3d.have = 0;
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
  const good = Boolean(connection && connection.effectiveType) || placesMapSignalGood();
  offline3d.unsure = !good;
  return good;
}
// The visit may have shown by now that the signal is good.
function offline3dSignal() { if (offline3d.unsure) offline3dSoon(); }

const offline3dWorker = () => (!offline3d.held && "serviceWorker" in navigator ? navigator.serviceWorker.controller : null);
const offline3dCanGoOn = () => offline3dWanted() && navigator.onLine !== false && document.visibilityState === "visible" && Boolean(offline3dWorker());
// A 3D map on its way to the screen has the signal to itself.
const offline3dOpening = () => placesMap3d.loading || (typeof nav3dButtonState === "function" && nav3dButtonState() === "nav-wait");

// The service worker fetches the file into its cache and says how that went: { ok, full }, or `aside` for one that was
// stopped to leave the signal to something else. One that is given up on is no longer fetched. One already on its way is joined; the engine on its way for the base set is then asked for again for the
// whole map, which costs a check and leaves the mark.
function offline3dSave(url, base = false) {
  const going = offline3d.coming.get(url);
  if (going) return !base && going.base && url.includes("/js/") ? going.said.then((answer) => (offline3dWanted() ? offline3dSave(url) : answer)) : going.said;
  const worker = offline3dWorker();
  if (!worker) return Promise.resolve({ ok: false });
  const entry = { base };
  entry.said = new Promise((resolve) => {
    const channel = new MessageChannel();
    const done = (answer) => { clearTimeout(late); channel.port1.close(); offline3d.coming.delete(url); resolve(answer); };
    entry.stop = (aside = false) => { channel.port1.postMessage("abort"); done({ ok: false, aside }); };
    const late = setTimeout(() => entry.stop(), OFFLINE_3D_ANSWER_MS);
    channel.port1.onmessage = (event) => done(event.data || { ok: false });
    worker.postMessage({ type: "SAVE_FILE", url, base }, [channel.port2]);
  });
  offline3d.coming.set(url, entry);
  return entry.said;
}
const offline3dComing = (url) => offline3d.coming.has(offline3dUrl(url));

// What the page itself is fetching of the base set (placesMapFetchAhead, and the opening of the map) is waited for, not fetched
// beside it.
function offline3dPageFetch({ code, path }) {
  const fetching = code ? placesMap3d.coming || placesMap3d.script : placesMap3d.asked && placesMap3d.asked.get(`./${path}`);
  return Promise.resolve(fetching).catch(() => {});
}

// A 3D map starts to open: what of the base set is on its way and it does not begin on is stopped, to be saved afterwards.
function offline3dAside() {
  const begins = new Set([placesMapEngine(), ...placesMapFirst().map(({ url }) => url)].map(offline3dUrl));
  for (const [url, { base, stop }] of [...offline3d.coming]) if (base && !begins.has(url)) stop(true);
}

// Whether the map is being opened or moved, or has been within the last moment: by a finger, or gliding or flying by itself.
function offline3dMoving() {
  const { map, mode } = placesMap3d;
  if (placesMapBusy() || offline3dOpening() || (map && mode !== "hidden" && map.lens.moving)) offline3d.movedAt = performance.now();
  return performance.now() - offline3d.movedAt < OFFLINE_3D_QUIET_MS;
}

// A worker that is not yet in charge of the page, as on a first visit, is waited for a little.
function offline3dAwaitWorker() {
  return new Promise((resolve) => {
    if (offline3dWorker() || !("serviceWorker" in navigator)) { resolve(Boolean(offline3dWorker())); return; }
    const done = () => { clearTimeout(late); navigator.serviceWorker.removeEventListener("controllerchange", done); resolve(Boolean(offline3dWorker())); };
    const late = setTimeout(done, OFFLINE_3D_WORKER_MS);
    navigator.serviceWorker.addEventListener("controllerchange", done);
  });
}

async function offline3dNoRoom(bytes) {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota - usage < bytes + OFFLINE_3D_SPARE_BYTES;
  } catch { return false; }
}

const offline3dBaseCanGoOn = () => offline3dBaseWanted() && offline3dGoodConnection() && navigator.onLine !== false
  && document.visibilityState === "visible" && Boolean(offline3dWorker());

// One run over the base set, which nothing on screen tells of. It stands aside while the map is opened or moved.
async function offline3dBaseRun() {
  const width = offline3dBaseWanted() && placesMapLandWidth();
  if (!width || offline3d.basing || offline3d.baseFull || offline3d.baseDone === width || !offline3dBaseCanGoOn()) return;
  // The app's own offline data comes first. When it is all saved, the run is asked for again (js/nav.js).
  if (!state.offlineSave?.complete) { requestOfflineSaveStatus(); return; }
  offline3d.basing = true;
  let inRow = 0;
  try {
    const files = await offline3dBaseList();
    const held = await Promise.all(files.map(offline3dHeld));
    const queue = files.filter((file, i) => !held[i]);
    if (!queue.length) offline3d.baseDone = width;
    else if (await offline3dNoRoom(queue.reduce((sum, { bytes }) => sum + bytes, 0))) offline3d.baseFull = true;
    else {
      await Promise.all(Array.from({ length: OFFLINE_3D_AT_ONCE }, async () => {
        while (queue.length && !offline3d.baseFull && inRow < OFFLINE_3D_FAILURES && offline3dBaseCanGoOn()) {
          if (offline3dMoving()) { await new Promise((resolve) => setTimeout(resolve, 500)); continue; }
          const file = queue.shift();
          await offline3dPageFetch(file);
          // The map may have fetched it for itself by now.
          if (await offline3dHeld(file) || !offline3dBaseCanGoOn()) continue;
          const answer = await offline3dSave(file.url, true);
          if (answer.ok) inRow = 0;
          else if (answer.full) offline3d.baseFull = true;
          else if (answer.aside) queue.unshift(file);
          else if (offline3dBaseCanGoOn()) inRow += 1;
        }
      }));
    }
  } catch {}
  offline3d.basing = false;
  // Navigation switched on meanwhile: on from here to the whole map.
  if (offline3dWanted() && offline3d.phase !== "full") offline3dSoon();
}

// One run: each missing file is asked for once. One that fails waits for the next run.
async function offline3dRun() {
  if (!offline3dWanted()) { offline3dShow(); return offline3dBaseRun(); }
  // Without a worker it starts by itself once there is one; asked for, it waits for it, and says if none comes.
  if (offline3d.running || navigator.onLine === false || document.visibilityState !== "visible"
    || (!offline3d.asked && (!offline3dGoodConnection() || !offline3dWorker()))) { offline3dShow(); return; }
  offline3d.running = true;
  offline3d.look += 1;
  let failed = 0;
  let inRow = 0;
  let full = false;
  try {
    if (!offline3dWorker()) {
      offline3d.saving = true;
      offline3dShow();
      if (!(await offline3dAwaitWorker())) throw new Error("no service worker to save with");
    }
    const queue = await offline3dCheck();
    full = queue.length > 0 && await offline3dNoRoom(offline3d.total - offline3d.have);
    if (queue.length && !full) {
      offline3d.phase = "missing";
      offline3d.saving = true;
      offline3dShow();
      requestPersistentStorage();
      await Promise.all(Array.from({ length: OFFLINE_3D_AT_ONCE }, async () => {
        while (queue.length && !full && inRow < OFFLINE_3D_FAILURES && offline3dCanGoOn()) {
          if (offline3dOpening()) { await new Promise((resolve) => setTimeout(resolve, 500)); continue; }
          const file = queue.shift();
          const answer = await offline3dSave(file.url);
          if (answer.ok) { offline3d.have += file.bytes; inRow = 0; }
          else if (answer.full) full = true;
          else if (answer.aside) queue.unshift(file);
          // Lost with the signal, or with the page put away: that is no failure, and it goes on from there.
          else if (offline3dCanGoOn()) { failed += 1; inRow += 1; }
          offline3dShow();
        }
      }));
    }
    const missing = await offline3dCheck();
    offline3d.phase = !missing.length ? "ready" : full ? "full" : failed ? "failed" : "missing";
  } catch {
    offline3d.phase = navigator.onLine !== false && document.visibilityState === "visible" ? "failed" : "missing";
  }
  offline3d.running = false;
  offline3d.saving = false;
  offline3dShow();
  if (!offline3dWanted()) offline3dSoon();
  // With no room for all of it, the base set may still fit.
  else if (offline3d.phase === "full") await offline3dBaseRun();
}

// A few seconds from now, once the app is at rest.
function offline3dSoon() {
  clearTimeout(offline3d.timer);
  offline3d.timer = 0;
  if (Native.isNative || typeof map3dPreferenceOn !== "function" || !map3dPreferenceOn()) return;
  offline3d.timer = setTimeout(() => {
    offline3d.timer = 0;
    if (!state.dataLoaded || placesMapBusy() || offline3dOpening()) offline3dSoon();
    else offline3dRun().then(offline3dMark);
  }, OFFLINE_3D_WAIT_MS);
}

// The line under the 3D navigation switch: { status, text, button }, or null while there is nothing to say yet.
function offline3dView() {
  if (offline3d.phase === "ready") return { status: "ready", text: "Ready offline" };
  if (offline3d.phase === "full") return { status: "full", text: "Not enough space on this phone to save it.", button: "Try again" };
  const percent = offline3d.total ? Math.min(99, Math.floor((offline3d.have / offline3d.total) * 100)) : 0;
  if (navigator.onLine === false) return offline3d.phase ? { status: "offline", text: `No connection. ${percent}% saved.` } : null;
  if (offline3d.saving) return { status: "saving", text: `Saving for offline, ${percent}%`, say: "Saving for offline" };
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
    if (typeof trackFeature === "function") trackFeature("offline-save", "start");
    // A choice of the whole map, which is kept: what a later release changes of it is saved too.
    setNav3dPreference(true);
    offline3d.phase = "missing";
    offline3dRun().then(offline3dMark);
  });
  offline3dShow();
  if (nav3dPreferenceOn()) offline3dLook();
}

// The switch has been turned.
function offline3dSwitched(on) {
  const row = document.getElementById("settingsOffline3d");
  if (row) row.hidden = !on;
  if (on) offline3dLook();
  else offline3d.asked = false;
  offline3dSoon();
}

const offline3dAbort = () => { for (const { stop } of [...offline3d.coming.values()]) stop(); };

// 3D view turned off: nothing more of the map is fetched, what is on its way included. The kept script is deleted with it.
function offline3dStop() {
  clearTimeout(offline3d.timer);
  offline3d.asked = false;
  offline3d.baseDone = "";
  offline3dAbort();
  try { localStorage.removeItem(PLACES_MAP_SAVED_KEY); } catch {}
}

// An update is about to take over. The worker it replaces stays for as long as it is fetching a file, so what is being saved
// is stopped and no more is started. The page is reloaded, or the new worker takes charge; failing both, saving goes on later.
function offline3dHold() {
  offline3d.held = true;
  offline3dAbort();
  setTimeout(() => { offline3d.held = false; offline3dSoon(); }, OFFLINE_3D_HOLD_MS);
}

function wirePlacesMapOffline() {
  if (Native.isNative) return;
  offline3dSoon();
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") offline3dSoon(); });
  window.addEventListener("online", () => { offline3dShow(); offline3dSoon(); });
  window.addEventListener("offline", offline3dShow);
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("controllerchange", () => {
    offline3d.held = false;
    offline3d.baseDone = "";
    offline3dSoon();
  });
}
