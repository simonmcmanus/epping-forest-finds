// DEV ONLY: a fake GPS fix placed at (or 5, 10 or 100 m from) any place the app knows, so Community
// features (verify within COMMUNITY_NEAR_METRES, arrival, adventure, moved-tree, scoring) can be tried
// without walking to the forest. Its controls are a section at the bottom of the Settings screen. See
// "Dev fake tree" in spec/spec-community.md.
//
// This file is never referenced by app.html or any committed page. server.js (the local dev server)
// injects it, and first sets window.__FF_DEV_TOOLS_ALLOWED__, into the app pages it serves. Without
// that flag this script does nothing, and scripts/strip-dev-tools.js deletes it from every deploy build.
// Inert unless switched on: ?fakeTree=1 (or ?fakeTree=<tag, record number or name fragment>), kept in
// localStorage so reloads stay on; ?fakeTree=off switches it off.
(function () {
  "use strict";
  var KEY = "ff-dev-fake-tree";
  var win = typeof window !== "undefined" ? window : null;
  if (!win) return;
  var store = null;
  try { store = win.localStorage; } catch (e) { store = null; }
  var LOC_KEY = "ff-location-v1";
  function clear() { try { if (store) store.removeItem(KEY); } catch (e) {} }

  if (win.__FF_DEV_TOOLS_ALLOWED__ !== true) { clear(); return; }

  var param = null;
  try { param = new URLSearchParams(win.location.search).get("fakeTree"); } catch (e) {}
  if (param === "off") {
    // Remove the stored location choice only if this script wrote it (recorded alongside the activation).
    try {
      var prev = store && JSON.parse(store.getItem(KEY) || "null");
      if (prev && prev.wroteLocation && store) store.removeItem(LOC_KEY);
    } catch (e) {}
    clear();
    return;
  }

  var saved = null;
  try { saved = store && JSON.parse(store.getItem(KEY) || "null"); } catch (e) { saved = null; }
  if (param === null && !saved) return;

  // Bedford's Oak (record 23941), so the first fix is right without waiting for tree data to load.
  var DEFAULT_TREE = { recordNumber: "23941", tag: "0", name: "Bedford's Oak", kind: "Veteran tree", lat: 51.6422064, lon: 0.0279402 };
  var DIRS = { N: [1, 0], E: [0, 1], S: [-1, 0], W: [0, -1] };
  // Metres per degree of latitude on the sphere the haversine distance uses (R = 6371000 m).
  var M_PER_DEG = 6371000 * Math.PI / 180;
  var cfg = {
    wroteLocation: !!(saved && saved.wroteLocation),
    tree: (saved && saved.tree && isFinite(saved.tree.lat) && isFinite(saved.tree.lon) && saved.tree) || DEFAULT_TREE,
    // Older stored choices have only north/east metres; "dist"/"dir" (set from the Settings section) win.
    north: (saved && saved.north) || 0,
    east: (saved && saved.east) || 0,
    dist: saved && isFinite(saved.dist) ? Number(saved.dist) : null,
    dir: saved && DIRS[saved.dir] ? saved.dir : "N",
    accuracy: (saved && saved.accuracy) || 5,
    query: param && param !== "1" ? param : (saved && saved.query) || ""
  };
  function persist() { try { if (store) store.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} }
  persist();

  // ---- the fake geolocation -------------------------------------------------------------------
  var watchers = {};
  var nextId = 1;
  var ready = Promise.resolve();

  function offset() {
    if (cfg.dist === null) return { n: cfg.north, e: cfg.east };
    return { n: DIRS[cfg.dir][0] * cfg.dist, e: DIRS[cfg.dir][1] * cfg.dist };
  }
  function fix() {
    var t = cfg.tree, o = offset();
    return {
      coords: {
        latitude: t.lat + o.n / M_PER_DEG,
        longitude: t.lon + o.e / (M_PER_DEG * Math.cos(t.lat * Math.PI / 180)),
        accuracy: cfg.accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null
      },
      timestamp: Date.now()
    };
  }
  function emit() {
    Object.keys(watchers).forEach(function (id) { try { watchers[id](fix()); } catch (e) {} });
  }
  var fake = {
    getCurrentPosition: function (ok) { ready.then(function () { if (ok) ok(fix()); }); },
    watchPosition: function (ok) {
      var id = nextId++;
      watchers[id] = ok;
      ready.then(function () { if (watchers[id]) ok(fix()); });
      return id;
    },
    clearWatch: function (id) { delete watchers[id]; }
  };
  try {
    Object.defineProperty(win.navigator, "geolocation", { configurable: true, get: function () { return fake; } });
  } catch (e) { return; }
  setInterval(emit, 1000);

  try {
    var perms = win.navigator.permissions;
    var realQuery = perms && perms.query ? perms.query.bind(perms) : null;
    var patched = function (desc) {
      if (desc && desc.name === "geolocation") {
        return Promise.resolve({ state: "granted", name: "geolocation", onchange: null, addEventListener: function () {}, removeEventListener: function () {} });
      }
      return realQuery ? realQuery(desc) : Promise.reject(new TypeError("unsupported"));
    };
    if (perms) perms.query = patched;
    else Object.defineProperty(win.navigator, "permissions", { configurable: true, value: { query: patched } });
  } catch (e) {}
  // Boot asks for the stored location choice before the browser permission; answer it too.
  try {
    if (store && !store.getItem(LOC_KEY)) { store.setItem(LOC_KEY, "granted"); cfg.wroteLocation = true; persist(); }
  } catch (e) {}

  // ---- place lookup ---------------------------------------------------------------------------
  // Any place the app knows: veteran trees (data/trees chunks) and landmarks (the app's own loaded list).
  var allTrees = null;
  function loadTrees() {
    if (allTrees) return allTrees;
    allTrees = win.fetch("/data/trees/index.json").then(function (r) { return r.json(); }).then(function (index) {
      return Promise.all(index.chunks.map(function (c) {
        return win.fetch("/" + c.url).then(function (r) { return r.json(); }).then(function (j) { return j.trees || []; }, function () { return []; });
      }));
    }).then(function (lists) {
      return [].concat.apply([], lists).map(function (t) {
        var g = t.location && t.location.wgs84;
        return g ? { recordNumber: String(t.recordNumber), tag: String(t.tagNumber), name: t.commonName || "Tree", kind: "Veteran tree", lat: g.latitude, lon: g.longitude } : null;
      }).filter(Boolean);
    }).catch(function () { return []; });
    return allTrees;
  }
  function appPlaces() {
    var list = [];
    try {
      if (typeof state !== "undefined" && state && state.landmarks) list = state.landmarks;
    } catch (e) {}
    return list.map(function (p) {
      var lat = Number(p.latitude !== undefined ? p.latitude : p.lat), lon = Number(p.longitude !== undefined ? p.longitude : p.lon);
      return p && p.name && isFinite(lat) && isFinite(lon)
        ? { name: String(p.name), kind: String(p.categoryLabel || p.category || "Place"), lat: lat, lon: lon }
        : null;
    }).filter(Boolean);
  }
  function has(text, q) { return String(text).toLowerCase().indexOf(q) >= 0; }
  function search(q) {
    q = String(q).trim().toLowerCase();
    if (!q) return Promise.resolve([]);
    return loadTrees().then(function (trees) {
      var exact = trees.filter(function (t) { return t.recordNumber === q || t.tag === q; });
      var places = appPlaces().filter(function (p) { return has(p.name, q) || has(p.kind, q); })
        .sort(function (a, b) { return (has(b.name, q) ? 1 : 0) - (has(a.name, q) ? 1 : 0); }).slice(0, 5);
      var named = trees.filter(function (t) { return exact.indexOf(t) < 0 && has(t.name, q); });
      return exact.concat(places, named).slice(0, 8);
    });
  }
  function label(t) { return t.recordNumber ? t.name + " #" + t.recordNumber + " (tag " + t.tag + ")" : t.name; }
  var picked = false;
  function choose(t) {
    // A manual pick wins over the startup ?fakeTree=<name> search, now and after a reload.
    picked = true; cfg.query = "";
    cfg.tree = t; cfg.dist = 0; cfg.north = 0; cfg.east = 0; persist(); emit(); render();
  }
  function setDistance(d) { cfg.dist = d; persist(); emit(); render(); }
  function setDirection(d) { cfg.dir = d; if (cfg.dist === null) cfg.dist = Math.round(Math.hypot(cfg.north, cfg.east)); persist(); emit(); render(); }
  if (cfg.query) {
    var startQuery = cfg.query;
    var hadPlaces = appPlaces().length > 0;
    ready = search(startQuery).then(function (r) {
      if (picked) return;
      if (r[0]) { cfg.tree = r[0]; persist(); emit(); }
      // Landmarks load after this script runs. If none were there yet and the query was not an exact
      // tree id, try again once they arrive (polling for at most 10 s).
      var exactTree = r[0] && r[0].recordNumber && (r[0].recordNumber === startQuery.trim() || r[0].tag === startQuery.trim());
      if (!hadPlaces && !exactTree && typeof win.setTimeout === "function") retryWhenLandmarksLoad(startQuery, Date.now());
    }).catch(function () {});
  }
  function retryWhenLandmarksLoad(q, started) {
    if (picked || Date.now() - started > 10000) return;
    win.setTimeout(function () {
      if (picked) return;
      if (!appPlaces().length) { retryWhenLandmarksLoad(q, started); return; }
      search(q).then(function (r) {
        if (picked) return;
        var landmark = r.filter(function (t) { return !t.recordNumber; })[0];
        if (landmark) { cfg.tree = landmark; cfg.dist = cfg.dist === null ? 0 : cfg.dist; persist(); emit(); render(); }
      }).catch(function () {});
    }, 250);
  }

  // ---- the Settings section -------------------------------------------------------------------
  var SECTION_ATTR = "data-dev-fake-location";
  var sections = [];
  function el(tag, text, css) {
    var e = win.document.createElement(tag);
    if (text) e.textContent = text;
    if (css) e.style.cssText = css;
    return e;
  }
  function button(label, fn, cls) {
    var b = el("button", label, "margin:2px 4px 2px 0;");
    b.type = "button";
    b.className = cls || "button button-ghost button-small";
    b.addEventListener("click", fn);
    return b;
  }
  function render() {
    var o = offset(), f = fix().coords;
    var text = label(cfg.tree) + " (" + (cfg.tree.kind || "Veteran tree") + "), " + Math.round(Math.hypot(o.n, o.e)) + " m away"
      + (Math.hypot(o.n, o.e) ? " " + cfg.dir : "") + " -> " + f.latitude.toFixed(6) + ", " + f.longitude.toFixed(6) + ", accuracy " + cfg.accuracy + " m";
    sections.forEach(function (s) {
      s.status.textContent = text;
      var d = Math.round(Math.hypot(o.n, o.e));
      s.dist.forEach(function (b) { b.btn.setAttribute("aria-pressed", String(b.value === d)); });
      s.dirs.forEach(function (b) { b.btn.setAttribute("aria-pressed", String(b.value === cfg.dir)); });
    });
  }
  function build() {
    var root = el("section");
    root.className = "settings-section";
    root.setAttribute(SECTION_ATTR, "");
    var title = el("h3", "Dev: fake location (local and preview only)");
    title.className = "settings-section-title";
    root.appendChild(title);
    var desc = el("p", "Pretend to stand next to any place. Find a place, then choose how far away you are.");
    desc.className = "settings-description";
    root.appendChild(desc);
    var status = el("p", "");
    status.className = "settings-description";
    status.setAttribute("role", "status");
    root.appendChild(status);

    var input = el("input", "", "width:100%;box-sizing:border-box;padding:6px;font:inherit;");
    input.type = "search"; input.placeholder = "Place name, tree tag or record no.";
    input.setAttribute("aria-label", "Find a place for the fake location");
    root.appendChild(input);
    var results = el("div");
    results.setAttribute("role", "list");
    var timer = null;
    function runSearch() {
      var q = input.value;
      if (!String(q).trim()) { results.textContent = ""; return; }
      search(q).then(function (r) {
        if (input.value !== q) return;
        results.textContent = "";
        if (!r.length) { results.appendChild(el("p", "No match", "margin:4px 0;")); return; }
        r.forEach(function (t) {
          results.appendChild(button(label(t) + " - " + (t.kind || "Place"), function () { results.textContent = ""; input.value = ""; choose(t); }));
        });
      });
    }
    input.addEventListener("input", function () { if (timer) clearTimeout(timer); timer = setTimeout(runSearch, 150); });
    root.appendChild(results);

    var distRow = el("div", "", "margin-top:6px;");
    var dist = [["At the place", 0], ["5 m away", 5], ["10 m away", 10], ["100 m away", 100]].map(function (p) {
      var b = button(p[0], function () { setDistance(p[1]); });
      distRow.appendChild(b);
      return { btn: b, value: p[1] };
    });
    root.appendChild(distRow);
    var dirRow = el("div");
    var dirs = ["N", "E", "S", "W"].map(function (d) {
      var b = button(d, function () { setDirection(d); });
      b.setAttribute("aria-label", "Direction " + d);
      dirRow.appendChild(b);
      return { btn: b, value: d };
    });
    root.appendChild(dirRow);

    var acc = el("select", "", "margin:2px 4px 2px 0;font:inherit;");
    acc.setAttribute("aria-label", "Fake GPS accuracy");
    [5, 20, 60].forEach(function (a) { var o = el("option", a + " m accuracy"); o.value = String(a); if (a === cfg.accuracy) o.selected = true; acc.appendChild(o); });
    acc.addEventListener("change", function () { cfg.accuracy = Number(acc.value); persist(); emit(); render(); });
    root.appendChild(acc);
    root.appendChild(button("Turn off", function () {
      clear();
      var u = new URL(win.location.href);
      u.searchParams.set("fakeTree", "off");
      win.location.replace(u.toString());
    }));
    sections = sections.filter(function (s) { return s.root.isConnected !== false; });
    sections.push({ root: root, status: status, dist: dist, dirs: dirs });
    render();
    return root;
  }
  // Settings is re-rendered each time it opens, so watch for its form and keep our section last in it.
  function inject() {
    var forms = win.document.querySelectorAll ? win.document.querySelectorAll(".settings-form") : [];
    for (var i = 0; i < forms.length; i++) {
      var form = forms[i];
      var mine = form.querySelector("[" + SECTION_ATTR + "]");
      if (mine && form.lastElementChild === mine) continue;
      if (mine) mine.remove();
      form.appendChild(build());
    }
  }
  function start() {
    inject();
    if (typeof win.MutationObserver === "function") {
      new win.MutationObserver(inject).observe(win.document.body, { childList: true, subtree: true });
    }
  }
  if (win.document.readyState === "loading") win.document.addEventListener("DOMContentLoaded", start);
  else start();
})();
