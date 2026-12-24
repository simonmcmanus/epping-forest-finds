// Epping Forest Finds — Theme: the Auto / Light / Dark appearance choice.
//
// A classic script loaded as a blocking <script> in app.html's <head>, so the resolved theme is on
// <html data-theme> before the first paint (no light flash on a dark phone). The stored choice is
// 'auto' (follow the phone, live), 'light' or 'dark'; css/base.css keys its dark tokens on
// :root[data-theme="dark"]. The map canvas reads window.ForestFindsTheme (resolved(), onChange()).
(function () {
  var KEY = "ff-theme";
  var CHOICES = ["auto", "light", "dark"];
  var BAR_COLOURS = { light: "#24382f", dark: "#0f1613" };
  var root = document.documentElement;
  var query = null;
  try { query = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null; } catch (e) { query = null; }
  var listeners = [];
  var current = "auto";
  var resolvedNow = "";

  function readChoice() {
    try {
      var stored = window.localStorage.getItem(KEY);
      return CHOICES.indexOf(stored) >= 0 ? stored : "auto";
    } catch (e) {
      return "auto";
    }
  }

  function resolve(choice) {
    if (choice === "light" || choice === "dark") return choice;
    return query && query.matches ? "dark" : "light";
  }

  function apply(notify) {
    var next = resolve(current);
    var changed = next !== resolvedNow;
    resolvedNow = next;
    root.dataset.theme = next;
    root.style.colorScheme = next;
    var meta = document.querySelector && document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", BAR_COLOURS[next]);
    if (changed && notify) {
      listeners.slice().forEach(function (callback) {
        try { callback(next); } catch (e) {}
      });
    }
  }

  function onSystemChange() {
    if (current === "auto") apply(true);
  }

  if (query) {
    if (query.addEventListener) query.addEventListener("change", onSystemChange);
    else if (query.addListener) query.addListener(onSystemChange);
  }

  window.ForestFindsTheme = {
    choice: function () { return current; },
    resolved: function () { return resolvedNow; },
    set: function (choice) {
      if (CHOICES.indexOf(choice) < 0) choice = "auto";
      current = choice;
      try { window.localStorage.setItem(KEY, choice); } catch (e) {}
      apply(true);
    },
    onChange: function (callback) {
      if (typeof callback === "function") listeners.push(callback);
    },
  };

  current = readChoice();
  apply(false);
})();

// The way out of a half-loaded app. Every other script is required, so if one does not arrive (weak signal) or
// arrives cut short, the screen stays blank: show app.html's #bootFailed card, whose button reloads. It lives in
// this file, the one script in <head>, so it is listening before any of the others is asked for.
(function () {
  if (!window.addEventListener) return;
  var scripts = /\/js\/(?!app-cache-version|data-cache-version)[\w-]+\.js(\?|$)/;

  function show() {
    var card = document.getElementById("bootFailed");
    if (!card || !card.hidden) return;
    card.hidden = false;
    // Last in <body>, so no card the app managed to raise before failing sits over the button.
    document.body.appendChild(card);
    document.getElementById("bootReloadButton").addEventListener("click", function () { window.location.reload(); });
  }

  window.addEventListener("error", function (event) {
    // A script that failed to download reports on its own element; one that threw while being read reports on
    // the window, and only counts while the page is still loading its scripts.
    var element = event.target !== window ? event.target : null;
    var failed = element ? element.tagName === "SCRIPT" && scripts.test(element.src)
      : document.readyState === "loading" && scripts.test(event.filename || "");
    if (!failed) return;
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show);
    else show();
  }, true);
})();
