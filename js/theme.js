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
  // The 3D map (places-map-3d.js) is not one of them: without it the 2D map is the map.
  var scripts = /\/js\/(?!app-cache-version|data-cache-version|places-map-3d)[\w-]+\.js(\?|$)/;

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

// What a member of the beta has and everybody else has not: Community as the last tab of the bar (Feedback without it), and the Walks tab of a
// town and of the forest. The answer is the server's and is kept on the device (COMMUNITY_FEATURES_KEY, js/community.js); the app draws both
// whenever it changes (js/app.js applyFeatureGates). The page is served with Community and without Walks, so what is not right for this reader is
// put right here as soon as it is parsed, before it is painted.
var drawCommunityTab = function (tab, on) {
  var icon = tab.querySelector("svg");
  var label = tab.querySelector(".nav-label");
  tab.setAttribute("href", on ? "/community" : "/feedback");
  if (icon) icon.innerHTML = on
    ? '<path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"/><circle cx="10" cy="8" r="3.5"/><path d="M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.7a3.5 3.5 0 0 1 0 6.6"/>'
    : '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>';
  if (label) label.textContent = on ? "Community" : "Feedback";
};
(function () {
  if (typeof MutationObserver !== "function") return;
  var kept = null;
  try { kept = JSON.parse(window.localStorage.getItem("ff-features-v1")); } catch (e) {}
  var member = Boolean(kept && kept.community && (!kept.at || kept.v === 2));
  var parsed = new MutationObserver(function () {
    var template = member && document.getElementById("explore-beta-tabs");
    if (template && template.nextElementSibling && template.content.firstElementChild) {
      if (!document.querySelector("#inspectorBody > .town-tabs")) {
        var strip = template.content.cloneNode(true);
        strip.querySelector("[data-town-tab=walks]").setAttribute("href", "/walks");
        template.before(strip);
      }
      template.remove();
      parsed.disconnect();
      return;
    }
    var served = member ? document.querySelector("#inspectorBody > .town-tabs") : document.getElementById("reportToggle");
    // It is whole once there is something after it. Not every page has tabs.
    if (served ? !served.nextElementSibling : !document.querySelector(".app + *")) return;
    parsed.disconnect();
    if (served && !member) drawCommunityTab(served, false);
    else if (served && !served.querySelector("[data-town-tab=walks]")) {
      var places = served.querySelector("[data-town-tab=places]").getAttribute("href");
      served.insertAdjacentHTML("beforeend", '<a class="town-tab" href="' + (places === "/places/" ? "/walks" : places + "walks/") + '" data-town-tab="walks">Walks</a>');
    }
  });
  parsed.observe(document.documentElement, { childList: true, subtree: true });
})();
