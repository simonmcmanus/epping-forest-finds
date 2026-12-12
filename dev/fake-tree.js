// DEV ONLY: a fake GPS fix placed at a chosen veteran tree, so Community features (verify within
// COMMUNITY_NEAR_METRES, arrival, adventure, moved-tree, scoring) can be tried without walking to the
// forest. See "Dev fake tree" in spec/spec-community.md.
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
  var DEFAULT_TREE = { recordNumber: "23941", tag: "0", name: "English Oak", lat: 51.6422064, lon: 0.0279402 };
  var cfg = {
    wroteLocation: !!(saved && saved.wroteLocation),
    tree: (saved && saved.tree) || DEFAULT_TREE,
    north: (saved && saved.north) || 0,
    east: (saved && saved.east) || 0,
    accuracy: (saved && saved.accuracy) || 5,
    query: param && param !== "1" ? param : (saved && saved.query) || ""
  };
  var M_PER_DEG = 111320;
  function persist() { try { if (store) store.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} }
  persist();

  // ---- the fake geolocation -------------------------------------------------------------------
  var watchers = {};
  var nextId = 1;
  var ready = Promise.resolve();

  function fix() {
    var t = cfg.tree;
    return {
      coords: {
        latitude: t.lat + cfg.north / M_PER_DEG,
        longitude: t.lon + cfg.east / (M_PER_DEG * Math.cos(t.lat * Math.PI / 180)),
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

  // ---- tree lookup ----------------------------------------------------------------------------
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
        return g ? { recordNumber: String(t.recordNumber), tag: String(t.tagNumber), name: t.commonName || "Tree", lat: g.latitude, lon: g.longitude } : null;
      }).filter(Boolean);
    });
    return allTrees;
  }
  function search(q) {
    q = String(q).trim().toLowerCase();
    return loadTrees().then(function (list) {
      if (!q) return [];
      var exact = list.filter(function (t) { return t.recordNumber === q || t.tag === q; });
      return exact.concat(list.filter(function (t) { return exact.indexOf(t) < 0 && t.name.toLowerCase().indexOf(q) >= 0; })).slice(0, 8);
    });
  }
  function choose(t) {
    cfg.tree = t; cfg.north = 0; cfg.east = 0; persist(); emit(); render();
  }
  if (cfg.query) {
    ready = search(cfg.query).then(function (r) { if (r[0]) { cfg.tree = r[0]; persist(); } }).catch(function () {});
  }

  // ---- the panel ------------------------------------------------------------------------------
  var panel = null, body = null, status = null, results = null, collapsed = false;
  function el(tag, text, css) {
    var e = win.document.createElement(tag);
    if (text) e.textContent = text;
    if (css) e.style.cssText = css;
    return e;
  }
  function button(label, fn) {
    var b = el("button", label, "margin:2px;padding:4px 6px;font:inherit;min-height:28px;");
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }
  function setOffset(n, e) { cfg.north = n; cfg.east = e; persist(); emit(); render(); }
  function nudge(n, e) { setOffset(cfg.north + n, cfg.east + e); }
  function render() {
    if (!status) return;
    status.textContent = cfg.tree.name + " #" + cfg.tree.recordNumber + " (tag " + cfg.tree.tag + "), "
      + Math.round(Math.hypot(cfg.north, cfg.east)) + "m away (N" + cfg.north + " E" + cfg.east + "), accuracy " + cfg.accuracy + "m";
  }
  function build() {
    panel = el("div", "", "position:fixed;left:6px;bottom:6px;z-index:2147483000;max-width:min(320px,92vw);background:#222;color:#fff;font:12px/1.3 system-ui,sans-serif;border:2px solid #f5a000;border-radius:8px;padding:6px;box-shadow:0 2px 8px rgba(0,0,0,.5);");
    panel.setAttribute("data-dev-fake-tree", "");
    var head = el("div", "", "display:flex;align-items:center;justify-content:space-between;gap:6px;");
    head.appendChild(el("strong", "DEV fake tree – local only"));
    var toggle = button("–", function () { collapsed = !collapsed; body.hidden = collapsed; toggle.textContent = collapsed ? "+" : "–"; });
    toggle.setAttribute("aria-label", "Collapse or expand the dev fake tree panel");
    head.appendChild(toggle);
    panel.appendChild(head);
    body = el("div");
    status = el("div", "", "margin:4px 0;");
    body.appendChild(status);

    var input = el("input", "", "width:70%;padding:4px;font:inherit;");
    input.type = "search"; input.placeholder = "tag, record no. or name";
    input.setAttribute("aria-label", "Find a tree");
    body.appendChild(input);
    body.appendChild(button("Find", function () {
      results.textContent = "Searching...";
      search(input.value).then(function (r) {
        results.textContent = r.length ? "" : "No match";
        r.forEach(function (t) { results.appendChild(button(t.name + " #" + t.recordNumber + " (tag " + t.tag + ")", function () { results.textContent = ""; choose(t); })); });
      });
    }));
    results = el("div");
    body.appendChild(results);

    var row1 = el("div");
    [["At tree", 0], ["5m", 5], ["15m", 15], ["50m", 50]].forEach(function (p) { row1.appendChild(button(p[0], function () { setOffset(p[1], 0); })); });
    body.appendChild(row1);
    var row2 = el("div");
    [["N", 5, 0], ["E", 0, 5], ["S", -5, 0], ["W", 0, -5]].forEach(function (p) { row2.appendChild(button(p[0] + " 5m", function () { nudge(p[1], p[2]); })); });
    body.appendChild(row2);

    var acc = el("select", "", "margin:2px;font:inherit;");
    acc.setAttribute("aria-label", "Fake GPS accuracy");
    [5, 20, 60].forEach(function (a) { var o = el("option", a + "m accuracy"); o.value = String(a); if (a === cfg.accuracy) o.selected = true; acc.appendChild(o); });
    acc.addEventListener("change", function () { cfg.accuracy = Number(acc.value); persist(); emit(); render(); });
    body.appendChild(acc);
    body.appendChild(button("Off", function () {
      clear();
      var u = new URL(win.location.href);
      u.searchParams.set("fakeTree", "off");
      win.location.replace(u.toString());
    }));
    panel.appendChild(body);
    win.document.body.appendChild(panel);
    render();
  }
  if (win.document.readyState === "loading") win.document.addEventListener("DOMContentLoaded", build);
  else build();
})();
