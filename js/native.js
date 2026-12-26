// Native capability layer: the one place the client learns whether it is running inside the
// Capacitor shell (native/, see spec/spec-native.md) and the only file that talks to Capacitor.
// Everything else asks `Native` and gets the web behaviour back unchanged when it is not native.
// Loaded first, before every other js/*.js, so the fetch rewrite below is in place before any
// request goes out.

(function () {
  // Safari before 16 (the iPhone app runs from 15.0) has no AbortSignal.timeout, and every request that uses it would throw.
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout !== "function") {
    AbortSignal.timeout = (ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("signal timed out", "TimeoutError")), ms);
      return controller.signal;
    };
  }

  const PRODUCTION_ORIGIN = "https://www.eppingforestfinds.uk";
  // Relative request paths that live on the Netlify site rather than in the app bundle. On the
  // web they resolve against the page's own origin; inside the shell the page origin is the
  // bundle (capacitor://localhost or https://localhost), so they are sent to the site instead.
  const REMOTE_PATH_PREFIXES = ["/api/", "/.netlify/functions/"];

  const capacitor = window.Capacitor;
  // window.__FORCE_NATIVE_SHIM__ lets Playwright run the native branches in a desktop browser:
  // { platform, plugins: { Geolocation } } stands in for what the shell injects.
  const shim = window.__FORCE_NATIVE_SHIM__ || null;
  const isNative = Boolean(shim)
    || Boolean(capacitor && typeof capacitor.isNativePlatform === "function" && capacitor.isNativePlatform());
  const platform = !isNative ? "web" : (shim ? shim.platform || "ios" : capacitor.getPlatform());
  const plugins = (shim && shim.plugins) || (capacitor && capacitor.Plugins) || {};
  if (platform === "android" && typeof document !== "undefined" && document.documentElement) document.documentElement.classList.add("native-android");
  const apiBase = isNative ? (window.__FOREST_FINDS_API_BASE__ || PRODUCTION_ORIGIN) : "";

  function remoteUrl(url) {
    if (!apiBase || typeof url !== "string") return url;
    return REMOTE_PATH_PREFIXES.some((prefix) => url.startsWith(prefix)) ? apiBase + url : url;
  }

  // --- Data updates (spec/spec-native.md "Delta updates") ---
  // The binary carries every dataset; the website publishes a manifest of the current ones
  // (data/manifest.json, scripts/lib/data-manifest.js). Changed files are downloaded into app
  // storage and recorded in DATA_INDEX_KEY, and requests for those paths are answered from storage
  // from the next launch on -- never mid-session, which would invalidate the loaded map.
  const DATA_INDEX_KEY = "ff-native-data-v1";
  const DATA_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
  const bundle = window.__FOREST_FINDS_BUNDLE__ || null;

  function readDataIndex() {
    try {
      const index = JSON.parse(localStorage.getItem(DATA_INDEX_KEY) || "null");
      // Downloaded for an older binary: this one bundles newer data, so those files are dropped.
      if (!index || !bundle || index.bundleGeneratedAt !== bundle.generatedAt) return null;
      return index;
    } catch {
      return null;
    }
  }

  function writeDataIndex(index) {
    try { localStorage.setItem(DATA_INDEX_KEY, JSON.stringify(index)); } catch {}
  }

  // What this launch loads: fixed at startup, so files adopted later in the session wait.
  const launchDataIndex = isNative ? readDataIndex() : null;

  function dataPath(url) {
    if (typeof url !== "string") return null;
    const clean = url.replace(/^\.?\//, "").split(/[?#]/)[0];
    return clean.startsWith("data/") ? clean : null;
  }

  function resolveDataUrl(url) {
    const path = launchDataIndex && dataPath(url);
    const entry = path && launchDataIndex.files[path];
    if (!entry) return url;
    return capacitor && typeof capacitor.convertFileSrc === "function" ? capacitor.convertFileSrc(entry.uri) : entry.uri;
  }

  let rawFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  // Set below once the sign-in module exists; the wrapper reads it per request.
  let signIn = null;
  if (isNative && rawFetch) {
    const nativeFetch = rawFetch;
    window.fetch = (input, init) => {
      const url = remoteUrl(input);
      if (signIn && signIn.wantsBearer(url)) return signIn.fetchWithBearer(nativeFetch, url, init);
      return nativeFetch(resolveDataUrl(url), init);
    };
  }

  async function sha256Hex(bytes) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function fetchJson(url) {
    const response = await rawFetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
  }

  // Resolves to { status: "updated" | "current" | "skipped" | "unavailable" | "failed", updated, dataVersion }.
  // `force` (Settings' "Check for map updates") ignores the once-a-day limit and Data Saver.
  async function checkForDataUpdates({ force = false } = {}) {
    const Filesystem = plugins.Filesystem;
    if (!isNative || !Filesystem || !bundle || !rawFetch || !(globalThis.crypto && crypto.subtle)) return { status: "unavailable" };
    const index = readDataIndex() || { bundleGeneratedAt: bundle.generatedAt, dataVersion: bundle.dataVersion, files: {} };
    if (!force && index.checkedAt && Date.now() - index.checkedAt < DATA_CHECK_INTERVAL_MS) return { status: "skipped" };
    if (!force && navigator.connection && navigator.connection.saveData) return { status: "skipped" };
    try {
      const [live, bundled] = await Promise.all([
        fetchJson(`${apiBase}/data/manifest.json`),
        fetchJson("data/manifest.json"),
      ]);
      const updated = [];
      let complete = true;
      for (const [path, meta] of Object.entries(live.files || {})) {
        const have = (index.files[path] && index.files[path].sha256) || (bundled.files[path] && bundled.files[path].sha256);
        if (have === meta.sha256) continue;
        try {
          const response = await rawFetch(`${apiBase}/${path}`, { cache: "no-store" });
          if (!response.ok) throw new Error(String(response.status));
          const bytes = new Uint8Array(await response.arrayBuffer());
          // Never adopted unless it is exactly the file the manifest describes.
          if (await sha256Hex(bytes) !== meta.sha256) throw new Error("checksum mismatch");
          const extension = path.slice(path.lastIndexOf("."));
          const written = await Filesystem.writeFile({
            path: `data-updates/${meta.sha256}${extension}`,
            data: new TextDecoder().decode(bytes),
            directory: "DATA",
            encoding: "utf8",
            recursive: true,
          });
          // One file at a time: an interrupted update leaves a consistent mix of bundled and
          // downloaded files, each of them whole and verified.
          index.files[path] = { sha256: meta.sha256, uri: written.uri };
          writeDataIndex(index);
          updated.push(path);
        } catch {
          complete = false;
        }
      }
      // A download the binary has since caught up with (or the site has dropped) is no longer needed.
      for (const path of Object.keys(index.files)) {
        const meta = live.files[path];
        if (!meta || (bundled.files[path] && bundled.files[path].sha256 === meta.sha256)) delete index.files[path];
      }
      if (complete) index.dataVersion = live.dataVersion;
      index.checkedAt = Date.now();
      writeDataIndex(index);
      return { status: !complete ? "failed" : updated.length ? "updated" : "current", updated, dataVersion: index.dataVersion };
    } catch {
      return { status: "failed", updated: [] };
    }
  }

  const data = isNative ? {
    // The data release this launch is showing.
    activeVersion: (launchDataIndex && launchDataIndex.dataVersion) || (bundle && bundle.dataVersion) || null,
    // When the website was last asked, from any launch (ms since epoch), or null.
    lastChecked() {
      const index = readDataIndex();
      return index && index.checkedAt ? index.checkedAt : null;
    },
    resolve: resolveDataUrl,
    checkForUpdates: checkForDataUpdates,
  } : null;

  // A GeolocationPositionError-shaped object, so callers can keep testing error.code === 1.
  function positionError(code, message) {
    return { code, message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
  }

  // The Capacitor Geolocation plugin behind navigator.geolocation's own callback API. Going
  // through the plugin is what keeps location to ONE system prompt on iOS: navigator.geolocation
  // inside WKWebView shows the app's location prompt and then WebKit's own per-origin
  // "localhost would like to use your current location" prompt on top of it, every launch.
  function nativeGeolocation(Geolocation) {
    let nextWatch = 1;
    const watches = new Map();

    async function errorFor(error) {
      try {
        const status = await Geolocation.checkPermissions();
        if (status && status.location === "denied") return positionError(1, "Location permission denied");
      } catch {}
      const message = (error && error.message) || "Location unavailable";
      return positionError(/time(d)?\s*out/i.test(message) ? 3 : 2, message);
    }

    return {
      getCurrentPosition(success, failure, options) {
        Geolocation.getCurrentPosition(options || {})
          .then((position) => success(position))
          .catch(async (error) => { if (failure) failure(await errorFor(error)); });
      },
      watchPosition(success, failure, options) {
        const id = nextWatch++;
        const callbackId = Geolocation.watchPosition(options || {}, async (position, error) => {
          if (!watches.has(id)) return;
          if (position) success(position);
          else if (failure) failure(await errorFor(error));
        });
        watches.set(id, Promise.resolve(callbackId));
        return id;
      },
      clearWatch(id) {
        const pending = watches.get(id);
        watches.delete(id);
        if (pending) pending.then((callbackId) => Geolocation.clearWatch({ id: callbackId })).catch(() => {});
      },
    };
  }

  const nativeLocation = isNative && plugins.Geolocation ? nativeGeolocation(plugins.Geolocation) : null;

  // "granted" | "denied" | "prompt" | "unknown" -- whether a location request right now would
  // answer silently, fail silently, or put a system prompt on screen. "unknown" (no Permissions
  // API, or it threw) is treated by callers as "prompt": never assume a silent answer.
  async function locationPermissionState() {
    try {
      if (isNative && plugins.Geolocation) {
        const status = await plugins.Geolocation.checkPermissions();
        const value = status && status.location;
        if (value === "granted" || value === "denied") return value;
        return value ? "prompt" : "unknown";
      }
      if (!navigator.permissions || typeof navigator.permissions.query !== "function") return "unknown";
      const status = await navigator.permissions.query({ name: "geolocation" });
      return status && ["granted", "denied", "prompt"].includes(status.state) ? status.state : "unknown";
    } catch {
      return "unknown";
    }
  }

  // Inside the shell the motion/orientation decision is the shell's, not the user's: Capacitor's
  // WKWebView delegate grants it without any dialog. WebKit still only accepts
  // DeviceOrientationEvent.requestPermission() from a user gesture, so the grant is collected
  // silently on the first tap of the session and `onGranted` re-attaches the listeners.
  function unlockMotionOnFirstGesture(onGranted) {
    if (!isNative) return;
    const Orientation = window.DeviceOrientationEvent;
    if (!Orientation || typeof Orientation.requestPermission !== "function") return;
    const events = ["touchend", "click"];
    const unlock = () => {
      events.forEach((type) => window.removeEventListener(type, unlock, true));
      Orientation.requestPermission()
        .then((result) => { if (result === "granted" && onGranted) onGranted(); })
        .catch(() => {});
    };
    events.forEach((type) => window.addEventListener(type, unlock, true));
  }

  // The home/lock screen widget (spec/spec-native.md "iPhone widgets"): the iPhone or Android app's own ForestWidget plugin, else null.
  function widgetBridge(ForestWidget) {
    return {
      // Resolves to whether the widget took it. Never throws: a widget problem is not the reader's.
      setState(state) {
        return Promise.resolve()
          .then(() => ForestWidget.setState({ json: JSON.stringify(state) }))
          .then(() => true, () => false);
      },
    };
  }

  // --- True-north heading (native/ios/App/App/ForestHeadingPlugin.swift, ForestHeadingPlugin.java) ---
  // Readings are { trueHeading, magneticHeading, accuracy, timestamp }; trueHeading is negative
  // until the plugin knows where it is, and accuracy (degrees) is negative when unreliable.
  function nativeHeading(ForestHeading) {
    let listening = null;
    let lastLocation = null;
    return {
      async start(onReading) {
        if (!listening) listening = Promise.resolve(ForestHeading.addListener("heading", onReading));
        try {
          const result = await ForestHeading.start();
          return Boolean(result && result.started);
        } catch {
          return false;
        }
      },
      stop() {
        Promise.resolve(ForestHeading.stop()).catch(() => {});
      },
      // Declination for true north; only re-sent once the walker has moved far enough for it to
      // change (it varies by well under a degree across the whole forest).
      setLocation(latitude, longitude) {
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        if (lastLocation && Math.abs(lastLocation.latitude - latitude) < 0.1 && Math.abs(lastLocation.longitude - longitude) < 0.1) return;
        lastLocation = { latitude, longitude };
        Promise.resolve(ForestHeading.setLocation({ latitude, longitude })).catch(() => {});
      },
    };
  }

  // --- The watch: Apple Watch (native/ios/App/App/ForestWatchPlugin.swift) or Wear OS (ForestWatchPlugin.java) ---
  // The two plugins have the same calls and checkIn event (spec/spec-native.md "Apple Watch", "Wear OS").
  // The walk last sent, kept across launches: a late check-in for an older walk must not move the Watch back to it.
  const WATCH_WALK_KEY = "ff-watch-walk-v1";
  // When a walk was last sent for its own sake (not just for a coin): the Watch follows it for 12 hours from then.
  const WATCH_ACTIVE_KEY = "ff-watch-walk-at-v1";
  // A send that fails (an Android phone with no watch app) is not repeated on every fix, only after this long.
  const WATCH_RETRY_MS = 60 * 1000;
  function watchLink(ForestWatch) {
    // What the last send of each kind failed with, and when.
    let failedWalk = null;
    let failedDestination = null;
    const justFailed = (failed, value) => failed !== null && failed.value === value && Date.now() - failed.at < WATCH_RETRY_MS;
    let sent = null;
    // The destination last sent ("" for none); null until the first, which clears what an earlier launch left there.
    let sentDestination = null;
    // When the walk screen was last opened or started again: the Watch stays ended until this is newer (0: not since launch).
    let openedAt = 0;
    return {
      get walkId() {
        try { return localStorage.getItem(WATCH_WALK_KEY); } catch { return null; }
      },
      // 0 when not known.
      get activeAt() {
        try { return Number(localStorage.getItem(WATCH_ACTIVE_KEY)) || 0; } catch { return 0; }
      },
      // A walk snapshot (walkSnapshotOf, js/walks.js). One that differs only in its timestamps is not sent again.
      // coinOnly: news of a coin, not of the walker on the walk, so it carries the old activeAt and does not renew it.
      send(snapshot, { coinOnly = false } = {}) {
        const stamped = { ...snapshot, openedAt, ...(coinOnly ? { activeAt: this.activeAt } : {}) };
        const { updatedAt, activeAt, ...content } = stamped;
        const key = JSON.stringify(content);
        if (key === sent || justFailed(failedWalk, key)) return;
        sent = key;
        failedWalk = null;
        try {
          localStorage.setItem(WATCH_WALK_KEY, snapshot.walkId);
          if (!coinOnly) localStorage.setItem(WATCH_ACTIVE_KEY, String(updatedAt));
        } catch {}
        Promise.resolve(ForestWatch.send({ snapshot: JSON.stringify(stamped) })).catch(() => {
          if (sent !== key) return;
          sent = null;
          failedWalk = { value: key, at: Date.now() };
        });
      },
      // { name, latitude, longitude, icon, at } for the place being navigated to (js/watch-destination.js), or null.
      destination(place) {
        const json = place ? JSON.stringify(place) : "";
        // An app build whose plugin has no such call goes without.
        if (json === sentDestination || justFailed(failedDestination, json) || typeof ForestWatch.destination !== "function") return;
        sentDestination = json;
        failedDestination = null;
        Promise.resolve(ForestWatch.destination({ destination: json })).catch(() => {
          if (sentDestination !== json) return;
          sentDestination = null;
          failedDestination = { value: json, at: Date.now() };
        });
      },
      // The walker opened the walk screen or started again: the next send goes even if unchanged.
      opened() { openedAt = Date.now(); sent = null; failedWalk = null; },
      // fn({ walkId, stopIndex, checkedAt }). The plugin keeps each check-in until ack(), and those it still holds are
      // handed over once this is listening, so fn must cope with a repeat.
      onCheckIn(fn) {
        Promise.resolve(ForestWatch.addListener("checkIn", fn))
          .then(() => ForestWatch.pending())
          .then((result) => ((result && result.checkIns) || []).forEach(fn))
          .catch(() => {});
      },
      ack(entry) { Promise.resolve(ForestWatch.ack(entry)).catch(() => {}); },
    };
  }

  // Screen kept on only while it is useful (navigating to a find in the foreground), and every
  // repeat of the same request is dropped so callers can say what they want on every fix.
  function keepAwakeControl(KeepAwake) {
    let awake = false;
    return {
      set(wanted) {
        if (!KeepAwake || wanted === awake) return;
        awake = wanted;
        Promise.resolve(wanted ? KeepAwake.keepAwake() : KeepAwake.allowSleep()).catch(() => {});
      },
      get active() { return awake; },
      get supported() { return Boolean(KeepAwake); },
    };
  }

  const CELEBRATION_PULSES_MS = [0, 80, 160, 240];
  const CELEBRATION_END_MS = 380;

  function hapticsControl(Haptics) {
    const run = (fn) => { if (Haptics) Promise.resolve().then(fn).catch(() => {}); };
    return {
      // Picking something: the lightest tap there is.
      select() { run(() => Haptics.impact({ style: "LIGHT" })); },
      // Arriving at the find you were walking to.
      arrive() { run(() => Haptics.notification({ type: "SUCCESS" })); },
      // Tapping a filter chip.
      rail() { run(() => Haptics.impact({ style: "LIGHT" })); },
      // Coins or a badge landing: firmer than a tap.
      reward() { run(() => Haptics.impact({ style: "MEDIUM" })); },
      // Any other tap on a control.
      tap() { run(() => Haptics.impact({ style: "LIGHT" })); },
      // A tree verified or a walk check-in: a run of strong pulses that ends in the success pattern. Built from
      // impacts because the plugin's own vibrate(duration) releases its engine as soon as it returns.
      celebrate() {
        CELEBRATION_PULSES_MS.forEach((at) => setTimeout(() => run(() => Haptics.impact({ style: "HEAVY" })), at));
        setTimeout(() => run(() => Haptics.notification({ type: "SUCCESS" })), CELEBRATION_END_MS);
      },
    };
  }

  // --- Home Screen quick actions (iOS, native/ios/App/App/ForestShortcutsPlugin.swift) ---
  // Long-pressing the app icon. The one place their titles, paths and icons (imagesets in the asset
  // catalog) are named; iOS shows them in this order.
  const HOME_SHORTCUTS = [
    { title: "Nearby", path: "/nearby", icon: "ShortcutNearby" },
    { title: "Walks", path: "/walks", icon: "ShortcutWalks", walksOnly: true },
    { title: "Search", path: "/nearby/search", icon: "ShortcutSearch" },
  ];
  // The last known walks answer, so a launch that does not know it yet keeps what is on the icon.
  const SHORTCUT_WALKS_KEY = "ff-native-shortcut-walks-v1";

  function homeShortcutsControl(ForestShortcuts) {
    let sent = null;
    return {
      // walks: true or false once the walks beta answer is known, null before that.
      set({ walks }) {
        if (!ForestShortcuts) return;
        let shown = walks;
        try {
          if (walks === null) shown = localStorage.getItem(SHORTCUT_WALKS_KEY) === "1";
          else localStorage.setItem(SHORTCUT_WALKS_KEY, walks ? "1" : "0");
        } catch {}
        shown = Boolean(shown);
        if (shown === sent) return;
        sent = shown;
        const items = HOME_SHORTCUTS.filter((item) => shown || !item.walksOnly)
          .map(({ title, path, icon }) => ({ title, path, icon }));
        // Refused: forget it, so the next call tries again.
        Promise.resolve().then(() => ForestShortcuts.set({ items })).catch(() => { sent = null; });
      },
    };
  }

  // --- Recording a walk for Apple Health (native/ios/App/App/ForestWalkRecorderPlugin.swift) ---
  // Every call resolves: a plugin that fails or throws answers with that call's plain failure.
  function walkRecorderControl(Recorder) {
    const call = (method, fallback, options) => Promise.resolve()
      .then(() => Recorder[method](options))
      .then((result) => result || fallback(), () => fallback());
    const idle = () => ({ state: "idle" });
    return {
      available: () => call("available", () => ({ available: false })),
      start: ({ walkId, title } = {}) => call("start", () => ({ started: false }), { walkId, title }),
      status: () => call("status", idle),
      finish: () => call("finish", idle),
      save: () => call("save", () => ({ saved: false, reason: "failed" })),
      discard: () => call("discard", idle),
    };
  }

  // --- A walk on the lock screen (native/ios/App/App/ForestWalkActivityPlugin.swift, ForestWalkActivityPlugin.java) ---
  // The plugin's calls as they are, plus its check-in event and the card's eppingforestfinds://walk/<id>?stop=N|checkpoint=N
  // link, both from a running app and as the address that launched it.
  // "End walk" on that card: this exact shape and nothing else.
  const END_WALK_LINK = /^eppingforestfinds:\/\/end-walk\/([A-Za-z0-9_-]+)$/;
  // "Stop" / "Done" on a picked place's card.
  const END_DESTINATION_LINK = "eppingforestfinds://end-destination";
  // "Stop" on the nearby card.
  const END_NEARBY_LINK = "eppingforestfinds://end-nearby";

  function walkLink(raw) {
    if (String(raw) === END_DESTINATION_LINK) return { endDestination: true };
    if (String(raw) === END_NEARBY_LINK) return { endNearby: true };
    const end = END_WALK_LINK.exec(String(raw));
    if (end) return { walkId: end[1], endWalk: true };
    let url;
    let id;
    const text = String(raw);
    // Parsed as an http address: an older Android WebView finds no host in an app scheme's one (see openLinkPath).
    if (text.slice(0, AUTH_LINK_PROTOCOL.length + 2).toLowerCase() !== `${AUTH_LINK_PROTOCOL}//`) return null;
    // A malformed percent-escape (e.g. %E0%A4%A) is a bad link: ignore it rather than throw.
    try {
      url = new URL(`http:${text.slice(AUTH_LINK_PROTOCOL.length)}`);
      id = decodeURIComponent(url.pathname.replace(/^\//, ""));
    } catch { return null; }
    if (!id) return null;
    // The nearby-trees card's link: one tree, by its #tree= key.
    if (url.hostname === "tree") return { treeKey: id };
    if (url.hostname !== "walk") return null;
    const walkId = id;
    const number = (name) => (/^\d+$/.test(url.searchParams.get(name) || "") ? Number(url.searchParams.get(name)) : null);
    return { walkId, stopIndex: number("stop"), checkpoint: number("checkpoint") };
  }

  // How long after listening starts the launch address and its replay as an event count as one tap.
  const LAUNCH_LINK_MS = 3000;
  const LOCK_LINK_SEEN_KEY = "ff-lock-link-seen";

  function walkActivityControl(Activity, App) {
    const listen = (target, event, handler) => { try { Promise.resolve(target.addListener(event, handler)).catch(() => {}); } catch {} };
    return {
      isSupported: () => Activity.isSupported(),
      start: (options) => Activity.start(options),
      update: (options) => Activity.update(options),
      stop: () => Activity.stop(),
      getState: () => Activity.getState(),
      startNearby: (options) => Activity.startNearby(options),
      updateNearby: (options) => Activity.updateNearby(options),
      stopNearby: () => Activity.stopNearby(),
      getNearbyState: () => Activity.getNearbyState(),
      // Verifications the nearby card's own button made (spec/spec-native.md "Verify on the card").
      getNearbyVerified: () => Activity.getNearbyVerified(),
      ackNearbyVerified: (options) => Activity.ackNearbyVerified(options),
      // The list without a card (a followed walk), and a picked place. Never throwing where the build has no such call.
      shareNearby: async (options) => Activity.shareNearby(options),
      setDestination: async (options) => Activity.setDestination(options),
      clearDestination: async () => Activity.clearDestination(),
      openSettings: async () => Activity.openSettings(),
      onCheckIn: (handler) => listen(Activity, "checkIn", handler),
      // Android only: the nearby card's Stop button was pressed.
      onNearbyStopped: (handler) => listen(Activity, "nearbyStopped", handler),
      onOpen(handler) {
        if (!App) return;
        // iOS can report the address that launched the app twice, from getLaunchUrl and as an event, in either order.
        const since = Date.now();
        let unpaired = [];
        const open = (raw, from) => {
          if (Date.now() - since < LAUNCH_LINK_MS) {
            const twin = unpaired.findIndex((seen) => seen.url === raw && seen.from !== from);
            if (twin >= 0) { unpaired.splice(twin, 1); return; }
            unpaired.push({ url: raw, from });
          }
          // Capacitor keeps the launch address for the life of the process, so a reloaded page hears it again.
          let seen = null;
          try {
            seen = window.sessionStorage.getItem(LOCK_LINK_SEEN_KEY);
            window.sessionStorage.setItem(LOCK_LINK_SEEN_KEY, raw);
          } catch {}
          if (from === "launch" && seen === raw) return;
          const link = walkLink(raw);
          if (link) handler(link);
        };
        listen(App, "appUrlOpen", (event) => { if (event && event.url) open(event.url, "event"); });
        if (App.getLaunchUrl) Promise.resolve(App.getLaunchUrl()).then((event) => { if (event && event.url) open(event.url, "launch"); }).catch(() => {});
      },
    };
  }

  // The address to share or open on the website. Inside the shell the page's own location is
  // the bundle (capacitor://localhost/...), which means nothing to anyone else.
  function websiteUrl(path) {
    const local = path || `${window.location.pathname}${window.location.search}${window.location.hash}`;
    return isNative ? new URL(local, PRODUCTION_ORIGIN).href : new URL(local, window.location.href).href;
  }

  // Whether share() has anything to share through. Inside the shell the WebView may expose neither
  // browser API (capacitor:// is not a secure context to WebKit), so the plugin alone counts.
  function canShare() {
    if (isNative && plugins.Share) return true;
    return typeof navigator !== "undefined" && ("share" in navigator || "clipboard" in navigator);
  }

  // The native share sheet; on the web the browser's own, then the clipboard. Resolves to
  // "shared", "copied" or "failed".
  async function share({ title, text, url }) {
    const target = url || websiteUrl();
    try {
      if (isNative && plugins.Share) {
        await plugins.Share.share({ title, text, url: target, dialogTitle: title });
        return "shared";
      }
      if (navigator.share) {
        await navigator.share({ title, text, url: target });
        return "shared";
      }
    } catch (error) {
      if (error && /cancel|abort/i.test(`${error.name} ${error.message}`)) return "failed";
    }
    try {
      await navigator.clipboard.writeText(target);
      return "copied";
    } catch {
      return "failed";
    }
  }

  // --- Sharing a file (spec/spec-native.md "Sharing a photo") ---
  // The shell's WebView has no file share of its own: the file is written to the cache directory and its URI handed to
  // the Share plugin. The copy is kept until the next share or clearSharedFiles(), because Android's chooser answers
  // before the receiving app has necessarily read it.
  const SHARED_FILES_DIR = "shared-files";
  const canShareFile = Boolean(isNative && plugins.Share && plugins.Filesystem);

  async function clearSharedFiles() {
    if (!canShareFile) return;
    try { await plugins.Filesystem.rmdir({ path: SHARED_FILES_DIR, directory: "CACHE", recursive: true }); } catch {}
  }

  const base64Of = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  // Resolves to "shared", "cancelled" or "failed".
  async function shareFile({ name, blob }) {
    if (!canShareFile) return "failed";
    await clearSharedFiles();
    try {
      const written = await plugins.Filesystem.writeFile({ path: `${SHARED_FILES_DIR}/${name}`, data: await base64Of(blob), directory: "CACHE", recursive: true });
      await plugins.Share.share({ files: [written.uri] });
      return "shared";
    } catch (error) {
      await clearSharedFiles();
      return error && /cancel|abort/i.test(`${error.name} ${error.message}`) ? "cancelled" : "failed";
    }
  }

  // --- Locked-phone tree alerts (native/ios/App/App/ForestAlertsPlugin.swift; iPhone only) ---
  // status() and requestPermission() answer { notifications, location: "granted" | "denied" | "prompt", precise }.
  function treeAlertsControl(ForestAlerts) {
    const ask = (method, fallback) => Promise.resolve().then(method).catch(() => fallback);
    const unknown = { notifications: "prompt", location: "prompt", precise: false };
    return {
      status: () => ask(() => ForestAlerts.status(), unknown),
      requestPermission: () => ask(() => ForestAlerts.requestPermission(), unknown),
      start: (session) => ask(() => ForestAlerts.start(session), null).then((result) => Boolean(result && result.started)),
      stop: () => ask(() => ForestAlerts.stop()),
      openSettings: () => ask(() => ForestAlerts.openSettings()),
      // A tap made before the page was listening (a cold start) is held by the plugin and delivered now.
      onOpenTree(fn) { ask(() => ForestAlerts.addListener("openTree", (event) => fn(event && event.id))); },
    };
  }

  // Pages that exist only on the website (the weekly ledger, the contribute page) and links that
  // ask for a new window: inside the shell neither can open in the app's one WebView -- iOS hands
  // a new-window link to the system as a capacitor:// address it cannot open -- so they open on
  // the website in the system browser instead. Everything else stays in the app.
  const WEBSITE_ONLY_PATHS = [/^\/$/, /^\/reports(\/|$)/, /^\/contribute(\/|$)/, /^\/terms\.html$/];
  function routeWebsiteLinks() {
    if (!isNative || typeof document === "undefined") return;
    document.addEventListener("click", (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const link = event.target && event.target.closest ? event.target.closest("a[href]") : null;
      if (!link) return;
      const href = link.getAttribute("href");
      if (!href || href.startsWith("#") || /^(mailto|tel):/i.test(href)) return;
      const url = new URL(href, window.location.href);
      const sameApp = url.origin === window.location.origin;
      if (sameApp && link.target !== "_blank" && !WEBSITE_ONLY_PATHS.some((re) => re.test(url.pathname))) return;
      event.preventDefault();
      window.open(sameApp ? websiteUrl(`${url.pathname}${url.search}${url.hash}`) : url.href, "_blank");
    }, true);
  }
  routeWebsiteLinks();

  // --- Sign-in (spec/spec-native.md "Native sign-in (client)") ---
  // The page cannot take a cookie session from the provider redirect, so sign-in runs in the system
  // browser and comes back as eppingforestfinds://auth?code=..&state=.. . The code is traded, with the
  // PKCE verifier that never leaves this file's memory, for a bearer token held in the Keychain / Keystore.
  const AUTH_SESSION_KEY = "ff-native-session-v1";
  // Tokens signed out while the server could not be reached: [{token, expiresAt}], in the same secure store as the session,
  // revoked on reconnect and at launch, then forgotten. Once a token has expired there is nothing left to revoke.
  const AUTH_REVOKE_KEY = "ff-native-revoke-v1";
  const AUTH_REVOKE_MAX = 5;
  const AUTH_LINK_HOST = "auth";
  const AUTH_LINK_PROTOCOL = "eppingforestfinds:";
  // The only requests that carry the token: the endpoints the server's CORS grant lets send an Authorization
  // header and that read the session (netlify/edge-functions/native-cors.js). native-token, which makes the
  // token, needs none.
  const BEARER_PATHS = [
    "/api/auth/me", "/api/auth/link", "/api/auth/native-logout", "/api/auth/delete-account",
    "/api/community/overlay", "/api/features", "/api/beta/redeem", "/api/track",
    "/api/community/leaderboard", "/api/community/name",
  ];
  // Optional reads whose 401 does not drop the token: /api/auth/me decides, and can only say the account was deleted
  // while it is still sent the token.
  const AUTH_ME_DECIDES_PATHS = ["/api/community/leaderboard", "/api/community/name"];
  // Reading the stored token must not hold the app up if the keystore is slow: that launch starts signed out.
  const AUTH_RESTORE_TIMEOUT_MS = 4000;
  // After the browser reports it closed, a link that is already on its way (Android reports the tab
  // closing before it delivers the intent) still counts for this long.
  const AUTH_CANCEL_GRACE_MS = 800;
  const AUTH_SHEET_TIMEOUT_MS = 5 * 60 * 1000; // a system sign-in sheet nobody finishes (the app was backgrounded) is a failed attempt
  const AUTH_REQUEST_TIMEOUT_MS = 8000;
  const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  function base64url(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63];
      if (i + 1 < bytes.length) out += B64URL[(n >> 6) & 63];
      if (i + 2 < bytes.length) out += B64URL[n & 63];
    }
    return out;
  }

  const randomToken = (byteLength) => base64url(crypto.getRandomValues(new Uint8Array(byteLength)));

  async function challengeFor(verifier) {
    return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  }

  function timeoutSignal(ms) {
    return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ms) : undefined;
  }

  function withHeader(headers, name, value) {
    const copy = {};
    if (Array.isArray(headers)) headers.forEach(([k, v]) => { copy[k] = v; });
    else if (headers && typeof headers.forEach === "function") headers.forEach((v, k) => { copy[k] = v; });
    else Object.assign(copy, headers || {});
    copy[name] = value;
    return copy;
  }

  const listen = (target, event, handler) => { try { Promise.resolve(target.addListener(event, handler)).catch(() => {}); } catch {} };

  // An older Android WebView finds no host in an app scheme's address, so the app's own links are parsed as http ones.
  // Null for any other address; throws for one that will not parse.
  function ownLinkAsHttp(raw) {
    const text = String(raw);
    if (text.slice(0, AUTH_LINK_PROTOCOL.length + 2).toLowerCase() !== `${AUTH_LINK_PROTOCOL}//`) return null;
    return new URL(`http:${text.slice(AUTH_LINK_PROTOCOL.length)}`);
  }

  function nativeSignIn({ Browser, App, SecureStorage, ForestAuthSession }) {
    // iOS: the in-app plugin runs ASWebAuthenticationSession (shares Safari's Auth0 session) and hands back the callback URL.
    // Elsewhere (Android Custom Tabs, older builds) the system browser plus the appUrlOpen deep link do the same job.
    const authSession = ForestAuthSession && typeof ForestAuthSession.open === "function" ? ForestAuthSession : null;
    let session = null;
    let pending = null; // { verifier, state }: in memory only, single use
    let status = "signedOut"; // "signedOut" | "inProgress" | "failed" | "signedIn"
    let failure = null; // "failed" | "offline", while status is "failed"
    let exchanging = false; // the link came back and the code is being traded: nothing left to cancel
    let ended = false; // a stored sign-in was rejected or had expired; told once, until the next attempt
    const listeners = new Set();

    function set(next, why = null, sessionChanged = false) {
      status = next;
      failure = next === "failed" ? why : null;
      listeners.forEach((fn) => { try { fn({ status, failure, session: sessionChanged }); } catch {} });
    }
    const idle = () => (session ? "signedIn" : "signedOut");

    function validSession(value) {
      return Boolean(value) && typeof value === "object" && typeof value.token === "string" && value.token !== ""
        && typeof value.name === "string" && typeof value.account === "string" && Number.isFinite(value.expiresAt);
    }

    async function forget() {
      try { await SecureStorage.internalRemoveItem({ prefixedKey: AUTH_SESSION_KEY }); } catch {}
    }

    function discard(byServer = false) {
      if (!session) return Promise.resolve();
      session = null;
      if (byServer) ended = true;
      set(pending ? "inProgress" : "signedOut", null, true);
      return forget();
    }

    async function adopt(value) {
      session = { token: value.token, name: value.name, account: value.account, expiresAt: value.expiresAt, ...(typeof value.picture === "string" && value.picture ? { picture: value.picture } : {}) };
      set("signedIn", null, true);
      // Not stored (a storage failure) still signs in for this launch; the next launch asks again.
      try { await SecureStorage.internalSetItem({ prefixedKey: AUTH_SESSION_KEY, data: JSON.stringify(session) }); } catch {}
    }

    // The revoke queue (see AUTH_REVOKE_KEY). Every change goes through one chain so two never interleave.
    let revokeChain = Promise.resolve();
    const revokeLocked = (task) => { const run = revokeChain.then(task, task); revokeChain = run.catch(() => {}); return run; };
    // null when the keystore cannot be read (an error, or no answer within the same 4 s bound as the stored session): callers then
    // write nothing, so an unreadable queue is never replaced by a shorter one. A stored value that is not a list (corrupt) counts
    // as an empty queue, so the next write replaces it instead of the queue staying disabled for good.
    // Every keystore call on the queue (read, write, remove) gets the same bound, so one that hangs never stalls the chain.
    const KEYSTORE_NO_ANSWER = Symbol("no answer");
    async function revokeBounded(call) {
      let timer;
      // The call starts synchronously, so the bound's timer is always created after it.
      let pending;
      try { pending = Promise.resolve(call()); } catch (e) { pending = Promise.reject(e); }
      pending.catch(() => {});
      try {
        return await Promise.race([pending, new Promise((resolve) => { timer = setTimeout(() => resolve(KEYSTORE_NO_ANSWER), AUTH_RESTORE_TIMEOUT_MS); })]);
      } finally { clearTimeout(timer); }
    }
    async function revokeRead() {
      let stored;
      try { stored = await revokeBounded(() => SecureStorage.internalGetItem({ prefixedKey: AUTH_REVOKE_KEY })); } catch { return null; }
      if (stored === KEYSTORE_NO_ANSWER) return null;
      let list = [];
      try { list = stored && typeof stored.data === "string" ? JSON.parse(stored.data) : []; } catch { list = []; }
      return Array.isArray(list) ? list.filter((e) => e && typeof e.token === "string" && e.token && Number.isFinite(e.expiresAt) && e.expiresAt > Date.now()) : [];
    }
    // false when the write fails or gets no answer within the bound.
    async function revokeWrite(list) {
      try {
        const done = await revokeBounded(() => (list.length
          ? SecureStorage.internalSetItem({ prefixedKey: AUTH_REVOKE_KEY, data: JSON.stringify(list) })
          : SecureStorage.internalRemoveItem({ prefixedKey: AUTH_REVOKE_KEY })));
        return done !== KEYSTORE_NO_ANSWER;
      } catch { return false; }
    }
    const revokeOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
    // True when the token needs no further attempt: revoked, or refused for good (already revoked, invalid or expired: 4xx other than
    // 404/408/429). False on a network failure, a 5xx, 404 (more likely a bad deploy or routing than a refused token), 408 or 429.
    async function revokeSend(token) {
      try {
        const response = await rawFetch(`${apiBase}/api/auth/native-logout`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: timeoutSignal(AUTH_REQUEST_TIMEOUT_MS) });
        return response.ok || (response.status >= 400 && response.status < 500 && response.status !== 404 && response.status !== 408 && response.status !== 429);
      } catch { return false; }
    }
    // The lock is held only for short read-modify-write steps on the queue, never across a network request, so a sign-out
    // can always record its token at once. Tokens being sent right now are in `sending`, so none is ever sent twice at once.
    const sending = new Set();
    async function revokeSendOnce(token) {
      if (sending.has(token)) return false;
      sending.add(token);
      try { return await revokeSend(token); } finally { sending.delete(token); }
    }
    // Takes the resolved tokens out of the queue as it is now (anything added meanwhile stays).
    const revokeForget = (tokens) => revokeLocked(async () => {
      const after = await revokeRead();
      if (after && after.some((e) => tokens.includes(e.token))) await revokeWrite(after.filter((e) => !tokens.includes(e.token)));
    });
    // One request per queued token; the entry leaves the queue when revokeSend says it is done. Repeated calls (several
    // `online` events) share the flush already running; one call made meanwhile asks for one more pass afterwards (so a token
    // queued after the running pass read its list is still sent), however many calls arrive.
    let flushing = null;
    let flushAgain = false;
    const revokeFlushPass = async () => {
      if (revokeOffline()) return;
      const list = await revokeLocked(revokeRead);
      if (!list || !list.length) return;
      const done = [];
      for (const entry of list) if (!sending.has(entry.token) && (await revokeSendOnce(entry.token))) done.push(entry.token);
      if (done.length) await revokeForget(done);
    };
    const revokeFlush = () => {
      if (flushing) { flushAgain = true; return flushing; }
      const run = (async () => {
        do { flushAgain = false; await revokeFlushPass(); } while (flushAgain);
      })();
      flushing = run.finally(() => { flushing = null; });
      return flushing;
    };
    // Signing out: the token is queued at once (kept across a kill or an unreachable server, even while a flush is sending
    // other tokens), then its own revoke is tried from memory, even when the queue could not be written, unless the device
    // knows it is offline. Other queued tokens wait for the next launch or `online` event rather than holding this sign-out up.
    const revokeOwn = async (entry) => {
      await revokeLocked(async () => {
        const list = await revokeRead();
        if (list) await revokeWrite([...list.filter((e) => e.token !== entry.token), entry].slice(-AUTH_REVOKE_MAX));
      });
      if (revokeOffline()) return;
      if (await revokeSendOnce(entry.token)) await revokeForget([entry.token]);
    };

    const restore = (async () => {
      try {
        const stored = await SecureStorage.internalGetItem({ prefixedKey: AUTH_SESSION_KEY });
        const value = stored && typeof stored.data === "string" ? JSON.parse(stored.data) : null;
        if (!value) return;
        if (!validSession(value) || value.expiresAt <= Date.now()) {
          ended = true;
          // A late keystore answer must not clobber a sign-in the person has since started.
          if (!pending && !exchanging) set(idle());
          // A sign-in finished meanwhile has stored its own record: only a launch with no session clears the old one.
          if (!session) await forget();
          return;
        }
        if (!session) await adopt(value);
      } catch {}
    })();
    restore.then(() => revokeFlush());
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("online", () => {
        // Back online: a "you're offline" note has done its job. Nothing is started for the person.
        if (status === "failed" && failure === "offline") set(idle());
        revokeFlush();
      });
    }
    // A slow keystore only costs this launch its sign-in until the read lands (it still adopts a late answer); nothing stored is discarded.
    const ready = Promise.race([restore, new Promise((resolve) => setTimeout(resolve, AUTH_RESTORE_TIMEOUT_MS))]);

    async function exchange(attempt, code) {
      exchanging = true;
      set("inProgress");
      try {
        const response = await rawFetch(`${apiBase}/api/auth/native-token`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, verifier: attempt.verifier }),
          signal: timeoutSignal(AUTH_REQUEST_TIMEOUT_MS),
        });
        const body = response.ok ? await response.json() : null;
        if (!validSession(body)) { set("failed", "failed"); return; }
        await adopt(body);
      } catch {
        set("failed", "failed");
      } finally {
        exchanging = false;
      }
    }

    function closeSheet() {
      try { Promise.resolve(authSession ? authSession.cancel && authSession.cancel() : Browser.close()).catch(() => {}); } catch {}
    }

    function handleLink(raw) {
      let url;
      // Android parses it as open links are (see ownLinkAsHttp); null is another scheme's address.
      try { url = platform === "android" ? ownLinkAsHttp(raw) : new URL(String(raw)); } catch { return undefined; }
      if (!url) return undefined;
      const protocol = platform === "android" ? "http:" : AUTH_LINK_PROTOCOL;
      // Anything that is not exactly our own link, or arrives with no attempt under way, is not ours to act on.
      if (url.protocol !== protocol || url.hostname !== AUTH_LINK_HOST || url.port || url.username || url.password) return undefined;
      if (url.pathname !== "" && url.pathname !== "/") return undefined;
      if (!pending || url.searchParams.get("state") !== pending.state) return undefined;
      const attempt = pending;
      pending = null;
      closeSheet();
      const code = url.searchParams.get("code");
      if (url.searchParams.get("error") || !code || code.length > 2048) { set("failed", "failed"); return undefined; }
      return exchange(attempt, code);
    }

    function cancel() {
      if (!pending) return;
      pending = null;
      closeSheet();
      set(idle());
    }

    listen(Browser, "browserFinished", () => {
      const attempt = pending;
      if (!attempt) return;
      setTimeout(() => { if (pending === attempt) cancel(); }, AUTH_CANCEL_GRACE_MS);
    });

    const pathOf = (url) => url.slice(apiBase.length).split(/[?#]/)[0];
    const api = {
      get status() { return status; },
      get failure() { return failure; },
      get exchanging() { return exchanging; },
      get endedNotice() { return ended; },
      // What /api/auth/me would say: null until someone is signed in.
      get account() { return session ? { signedIn: true, name: session.name, account: session.account, ...(session.picture ? { picture: session.picture } : {}) } : null; },
      token: () => (session ? session.token : null),
      ready,
      challengeFor,
      onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      async start() {
        ended = false;
        if (typeof navigator !== "undefined" && navigator.onLine === false) { pending = null; set("failed", "offline"); return; }
        const attempt = { verifier: randomToken(32), state: randomToken(24) };
        pending = attempt;
        set("inProgress");
        try {
          const challenge = await challengeFor(attempt.verifier);
          if (pending !== attempt) return;
          const params = new URLSearchParams({ native: "1", challenge, nstate: attempt.state });
          const url = `${apiBase}/api/auth/login?${params}`;
          if (authSession) {
            // Resolves only when the system sheet ends: with the callback link, or by rejecting (cancelled, or an error).
            // Bounded per attempt: if the same attempt is still pending after 5 minutes the sheet is dismissed and the attempt fails.
            const bound = setTimeout(() => {
              if (pending !== attempt) return;
              pending = null;
              closeSheet();
              set("failed", "failed");
            }, AUTH_SHEET_TIMEOUT_MS);
            authSession.open({ url, callbackScheme: AUTH_LINK_PROTOCOL.replace(/:$/, "") }).then(
              (result) => {
                clearTimeout(bound);
                if (pending !== attempt) return;
                handleLink(result && result.url);
                // The sheet has closed: a callback that is not this attempt's own is a failed attempt, not one left pending.
                if (pending === attempt) { pending = null; set("failed", "failed"); }
              },
              (error) => {
                clearTimeout(bound);
                if (pending !== attempt) return;
                pending = null;
                if (error && error.code === "cancelled") set(idle());
                else set("failed", "failed");
              },
            );
            return;
          }
          await Browser.open({ url });
        } catch {
          if (pending === attempt) { pending = null; set("failed", "failed"); }
        }
      },
      cancel() { if (!exchanging) cancel(); },
      // Forgotten here at once; revoked on the server when it can be reached.
      async signOut() {
        const old = session;
        if (!old) return;
        await discard();
        await revokeOwn({ token: old.token, expiresAt: old.expiresAt });
      },
    };
    return {
      api,
      handleLink,
      wantsBearer: (url) => typeof url === "string" && Boolean(apiBase) && url.startsWith(apiBase) && BEARER_PATHS.includes(pathOf(url)),
      async fetchWithBearer(send, url, init) {
        await ready;
        const sent = session && session.token;
        const response = await send(url, sent ? { ...(init || {}), headers: withHeader(init && init.headers, "Authorization", `Bearer ${sent}`) } : init);
        // The server no longer knows this token (revoked, expired, or its store says signed out): drop it.
        if (sent && session && session.token === sent) {
          if (response.status === 401 && !AUTH_ME_DECIDES_PATHS.includes(pathOf(url))) await discard(true);
          else if (pathOf(url) === "/api/auth/me" && response.ok && typeof response.clone === "function") {
            const body = await response.clone().json().catch(() => null);
            if (body && body.signedIn === false) await discard(true);
          }
        }
        return response;
      },
    };
  }

  const signInReady = isNative && plugins.Browser && plugins.App && plugins.SecureStorage
    && globalThis.crypto && crypto.subtle && typeof crypto.getRandomValues === "function";
  signIn = signInReady ? nativeSignIn(plugins) : null;

  // --- Opening a screen from outside (spec/spec-native.md "Opening a screen from outside") ---
  // eppingforestfinds://open/<website path with query and hash>: what the Siri, Shortcuts and Spotlight entries open.
  // Any app can open the scheme, so only the path is passed on and the router accepts nothing but the app's own screens.
  const OPEN_LINK_HOST = "open";
  // Capacitor keeps the last URL it was opened with for the life of the process, so a reload of the page would be told
  // it again; the handled one is remembered here (cleared with the process, like Capacitor's own).
  const OPEN_LINK_SEEN_KEY = "ff-native-open-v1";
  // The launch link arrives twice (getLaunchUrl and the retained appUrlOpen): the second copy within this is the same tap.
  const OPEN_LINK_REPEAT_MS = 5000;

  // A universal link (spec/spec-native.md "Universal links (iOS)") arrives as the website's own https address, by the same
  // getLaunchUrl and appUrlOpen: its path is opened too, for the www host only.
  const WEB_LINK_HOST = "www.eppingforestfinds.uk";

  // A trail sign's address, /sign/<walk id>: opens that walk, marked so the app knows the reader came from the sign.
  const SIGN_PATH_PATTERN = /^\/sign\/([^/]+)\/?$/;

  function openLinkPath(raw) {
    const text = String(raw);
    let ownUrl;
    let url;
    try { ownUrl = ownLinkAsHttp(text); url = ownUrl || new URL(text); } catch { return null; }
    const own = Boolean(ownUrl) && url.hostname === OPEN_LINK_HOST;
    const web = url.protocol === "https:" && url.hostname === WEB_LINK_HOST;
    if ((!own && !web) || url.port || url.username || url.password) return null;
    const sign = SIGN_PATH_PATTERN.exec(url.pathname);
    if (sign) {
      url.pathname = `/walks/${sign[1]}`;
      url.searchParams.set("from", "sign");
    }
    return `${url.pathname || "/"}${url.search}${url.hash}`;
  }

  function nativeOpenLinks(App) {
    let subscriber = null;
    let waiting = null; // the latest path asked for before the app was ready
    let launchAnswered = false;
    let repeat = null; // { url, at }: the launch link just acted on, whose retained event is still to come
    const early = new Set(); // links whose event came before getLaunchUrl answered

    function deliver(url, path) {
      try { window.sessionStorage.setItem(OPEN_LINK_SEEN_KEY, url); } catch {}
      if (subscriber) subscriber(path);
      else waiting = path;
    }

    if (typeof App.getLaunchUrl === "function") {
      Promise.resolve(App.getLaunchUrl()).then((launch) => {
        launchAnswered = true;
        const url = launch && launch.url;
        const path = url ? openLinkPath(url) : null;
        let seen = null;
        try { seen = window.sessionStorage.getItem(OPEN_LINK_SEEN_KEY); } catch {}
        if (!path || early.has(url) || seen === url) return;
        repeat = { url, at: Date.now() };
        deliver(url, path);
      }).catch(() => {});
    }

    return {
      // True when the link was an open link (and is dealt with).
      handleLink(url) {
        const path = openLinkPath(url);
        if (path === null) return false;
        const again = repeat && repeat.url === url && Date.now() - repeat.at < OPEN_LINK_REPEAT_MS;
        repeat = null;
        if (!launchAnswered) early.add(url);
        if (!again) deliver(url, path);
        return true;
      },
      subscribe(fn) {
        subscriber = fn;
        const path = waiting;
        waiting = null;
        if (path !== null) fn(path);
      },
    };
  }

  const openLinks = (platform === "ios" || platform === "android") && plugins.App && typeof plugins.App.addListener === "function" ? nativeOpenLinks(plugins.App) : null;
  // One listener for every link: Capacitor hands a retained cold-launch event to the first listener added only.
  if (plugins.App && typeof plugins.App.addListener === "function" && (openLinks || signIn)) {
    listen(plugins.App, "appUrlOpen", (event) => {
      const url = event && event.url;
      if (openLinks && openLinks.handleLink(url)) return;
      if (signIn) signIn.handleLink(url);
    });
  }

  // Siri, Shortcuts and Spotlight (native/ios/App/App/ForestIntentsPlugin.swift), iPhone only.
  function nativeSiri(ForestIntents) {
    let supported = null;
    const call = (method, args) => Promise.resolve().then(() => ForestIntents[method](args));
    return {
      // False below iOS 16, where there are no App Shortcuts.
      available() {
        if (!supported) supported = call("available").then((r) => Boolean(r && r.available), () => false);
        return supported;
      },
      // `walks` in the order Siri should offer them: [{ id, title, subtitle, synonyms, icon }].
      setWalks: (walks) => call("setWalks", { walks }),
      // The categories and tree species Siri can show: [{ id (the path it opens), title, synonyms }].
      setCategories: (categories) => call("setCategories", { categories }),
      // The places and ponds Siri can head to, [{ id (the path it opens), title, subtitle }], and the ids of those it hears by
      // name, nearest first.
      setPlaces: ({ places, featured }) => call("setPlaces", { places, featured }),
      // Everything Spotlight should list apart from the trees, replacing what it had: [{ path, kind, title, subtitle, icon, keywords }].
      setSpotlight: (items) => call("setSpotlight", { items }),
      // The tagged trees, replacing what it had: { treePath, searchPath, icon, species: [name], rows: [[tag, species index, key?]] }.
      setTrees: (trees) => call("setTrees", trees),
      // Takes the walks, the Walks category and "Nearest walk" out, leaving the rest.
      removeWalks: () => call("removeWalks"),
      openShortcuts: () => call("openShortcuts").catch(() => {}),
    };
  }

  // { version, build } from the store build, or null on the web.
  async function appInfo() {
    if (!isNative || !plugins.App) return null;
    try {
      const info = await plugins.App.getInfo();
      return info ? { version: info.version, build: info.build } : null;
    } catch {
      return null;
    }
  }

  const api = {
    isNative,
    platform,
    apiBase,
    remoteUrl,
    // Read live rather than captured once, so a page (or a test) that replaces
    // navigator.geolocation after this file ran is still the one used on the web.
    get geolocation() {
      return nativeLocation || navigator.geolocation || null;
    },
    locationPermissionState,
    // False inside the shell: there is no in-app or system compass ask to make there.
    compassNeedsPrompt: !isNative,
    unlockMotionOnFirstGesture,
    widget: (platform === "ios" || platform === "android") && plugins.ForestWidget ? widgetBridge(plugins.ForestWidget) : null,
    // null on the web, where the browser's own deviceorientation events are the only source.
    heading: isNative && plugins.ForestHeading ? nativeHeading(plugins.ForestHeading) : null,
    // null on the web and in a build without the plugin.
    watch: (platform === "ios" || platform === "android") && plugins.ForestWatch ? watchLink(plugins.ForestWatch) : null,
    treeAlerts: isNative && platform === "ios" && plugins.ForestAlerts ? treeAlertsControl(plugins.ForestAlerts) : null,
    keepAwake: keepAwakeControl(isNative ? plugins.KeepAwake : null),
    haptics: hapticsControl(isNative ? plugins.Haptics : null),
    // No-op on the web, on Android and in a build without the plugin.
    homeShortcuts: homeShortcutsControl(platform === "ios" ? plugins.ForestShortcuts : null),
    // null everywhere but an iOS build that carries the recorder.
    walkRecorder: isNative && platform === "ios" && plugins.ForestWalkRecorder
      ? walkRecorderControl(plugins.ForestWalkRecorder) : null,
    // null everywhere but the iOS and Android apps with their plugin: the website has no lock-screen walk.
    walkActivity: (platform === "ios" || platform === "android") && plugins.ForestWalkActivity ? walkActivityControl(plugins.ForestWalkActivity, plugins.App) : null,
    share,
    canShare,
    canShareFile,
    shareFile,
    clearSharedFiles,
    websiteUrl,
    // The public site, whatever origin this build runs on (a preview or localhost included): what a share points at.
    productionOrigin: PRODUCTION_ORIGIN,
    appInfo,
    // null on the web. subscribe(fn) hands fn each path asked for from outside, the latest waiting one first.
    openLinks: openLinks ? { subscribe: openLinks.subscribe } : null,
    siri: platform === "ios" && plugins.ForestIntents ? nativeSiri(plugins.ForestIntents) : null,
    // null on the web, where the service worker keeps data fresh instead.
    data,
    // null on the web and wherever the shell lacks the browser, deep-link or secure-storage plugin;
    // the client then keeps the signed-out behaviour it had before sign-in existed.
    auth: signIn ? signIn.api : null,
  };
  window.Native = api;
  globalThis.Native = api;
})();
