// Runs before any app script on design-system/stage.html: the celebration demos call the app's real code, so everything
// that code could persist or send is replaced here first. Storage lives in memory, cookies and IndexedDB are off, only
// same-origin static files can be fetched, and history entries are not written. If storage cannot be replaced the page
// refuses to run a demo (window.DsSandboxOk stays false).
(function () {
  "use strict";
  const params = new URLSearchParams(location.search);
  function memoryStorage() {
    const map = new Map();
    return {
      getItem: (key) => (map.has(String(key)) ? map.get(String(key)) : null),
      setItem: (key, value) => { map.set(String(key), String(value)); },
      removeItem: (key) => { map.delete(String(key)); },
      clear: () => map.clear(),
      key: (index) => [...map.keys()][index] ?? null,
      get length() { return map.size; },
    };
  }
  const local = memoryStorage();
  const session = memoryStorage();
  const replace = (target, name, value) => { try { Object.defineProperty(target, name, { configurable: true, get: () => value }); } catch { /* checked below */ } };
  replace(window, "localStorage", local);
  replace(window, "sessionStorage", session);
  replace(window, "indexedDB", undefined);
  replace(window, "caches", undefined);
  replace(window, "BroadcastChannel", undefined);
  try { Object.defineProperty(document, "cookie", { configurable: true, get: () => "", set: () => {} }); } catch { /* no cookie writes are made by the demos */ }
  window.DsSandboxOk = window.localStorage === local && window.sessionStorage === session;

  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, document.baseURI);
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const blocked = method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/.netlify/");
    return blocked ? Promise.reject(new TypeError("Blocked in a design-system demo")) : realFetch(input, init);
  };
  replace(navigator, "sendBeacon", () => false);
  replace(navigator, "serviceWorker", undefined);
  window.XMLHttpRequest = undefined;
  window.WebSocket = undefined;
  history.pushState = () => {};
  history.replaceState = () => {};

  const theme = params.get("theme");
  if (window.DsSandboxOk && (theme === "light" || theme === "dark")) local.setItem("ff-theme", theme);
})();
