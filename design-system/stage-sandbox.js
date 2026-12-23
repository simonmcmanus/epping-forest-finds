// Runs before any app script on design-system/stage.html: the celebration demos call the app's real code, so everything
// that code could persist or send is replaced here first. Storage lives in memory, cookies and IndexedDB are off, only
// same-origin static files can be fetched, and history entries are not written. If storage cannot be replaced the page
// refuses to run a demo (window.DsSandboxOk stays false). Nothing can navigate away from the stage (see below).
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

  // Nothing in a demo may leave the stage: a link, form or script that navigated would open the real app on the walker's
  // own storage. Links and forms are cancelled before the app's handlers see them; the Navigation API also cancels
  // location changes made by script (browsers without it rely on the link and form guards and the frame's sandbox).
  const cancel = (event) => event.preventDefault();
  for (const type of ["click", "auxclick"]) {
    window.addEventListener(type, (event) => { if (event.target instanceof Element && event.target.closest("a, area")) cancel(event); }, true);
  }
  window.addEventListener("submit", cancel, true);
  HTMLFormElement.prototype.submit = () => {};
  window.open = () => null;
  if (window.navigation) window.navigation.addEventListener("navigate", (event) => { if (event.cancelable) cancel(event); });

  const theme = params.get("theme");
  if (window.DsSandboxOk && (theme === "light" || theme === "dark")) local.setItem("ff-theme", theme);
})();
