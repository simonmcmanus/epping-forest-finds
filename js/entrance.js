// Epping Forest Finds — the first-load entrance on the Nearby screen (spec/spec-data-rendering.md, "First-load entrance") and
// the shorter one on the Places panel ("Places panel entrance").
//
// A blocking script in app.html's <head>, after the stylesheets, so it is watching before the first element of the page
// exists. Each piece of the screen is animated from the moment it first appears, before it is first painted, so nothing is
// ever shown, hidden and shown again. It only moves and fades: nothing covers the page, input works throughout and the
// first tap, scroll or key press finishes it. The map's part is started by js/app.js (entranceMapCue) once the map is
// drawable; js/renderer.js reads the pins and ripple from here. Nothing is left running or styled afterwards.
(function (root) {
  "use strict";

  const SEEN_KEY = "ff-entrance-seen-v1";
  // Every address that opens the bare Nearby screen ("/" and /index.html are the native bundle's entry page).
  const NEARBY_PATHS = ["/", "/nearby", "/nearby/", "/app.html", "/index.html"];
  const CAMPAIGN_PARAM = /^(utm_\w+|fbclid|gclid)$/;
  // Past this from the start, nothing new begins: a screen that took this long to arrive just appears.
  const GIVE_UP_MS = 12000;
  // The longest the map's part waits for the reader's first fix before it plays where the map already is.
  const LOCATION_WAIT_MS = 3000;
  const PIN_LIFT_PX = 16;
  const ROWS_DEALT = 6;
  // /places/ and a town's own page, not the pages under a town.
  const PLACES_PATH = /^\/places(\/[a-z0-9-]+)?\/?$/;
  const PLACES_ROWS_DEALT = 8;

  // "full" on the first Nearby open of a visit, "short" on later ones, "places" on a load of the Places panel, null for no
  // entrance at all. `navigation` is how the page was reached; `arriving` is an arrival from the homepage's forest, whose
  // panel slides in whole (js/places-town-still.js).
  function entranceMode({ pathname, hash, search, reducedMotion, seen, navigation, arriving }) {
    if (reducedMotion || (hash && hash !== "#")) return null;
    for (const key of new URLSearchParams(search || "").keys()) if (!CAMPAIGN_PARAM.test(key)) return null;
    if (PLACES_PATH.test(pathname)) return arriving || navigation === "back_forward" ? null : "places";
    if (!NEARBY_PATHS.includes(pathname)) return null;
    return seen ? "short" : "full";
  }

  const clamp01 = (value) => Math.min(1, Math.max(0, value || 0));
  const easeOut = (t) => 1 - Math.pow(1 - clamp01(t), 3);

  // The pins' timing, built from the --motion-* tokens: a later open drops them straight away and close together.
  function entrancePinTiming(mode, { base, slow, entrance, stagger }) {
    return mode === "short" ? { from: 0, spread: base, drop: slow } : { from: stagger * 8, spread: entrance - stagger * 4, drop: slow * 2 };
  }

  // How a map pin looks `elapsed` ms after the map's cue. `ratio` is how far from the reader it is (0 near, 1 the edge
  // of the view): nearer pins start first. `lift` is how much of the drop is still to fall.
  function entrancePin(ratio, elapsed, { from, spread, drop }) {
    const eased = easeOut((elapsed - from - clamp01(ratio) * spread) / drop);
    return { alpha: eased, lift: 1 - eased };
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { entranceMode, entrancePin, entrancePinTiming };
  if (typeof document === "undefined" || !root.document || typeof MutationObserver !== "function") return;

  const html = document.documentElement;
  let seen = false;
  let reducedMotion = true;
  try {
    reducedMotion = root.matchMedia("(prefers-reduced-motion: reduce)").matches;
    seen = sessionStorage.getItem(SEEN_KEY) === "1";
  } catch (error) { /* storage blocked: every open is a first one */ }
  const navigation = performance.getEntriesByType("navigation")[0];
  const mode = entranceMode({
    pathname: location.pathname, hash: location.hash, search: location.search, reducedMotion, seen,
    navigation: navigation && navigation.type, arriving: Boolean(html.dataset.arrival),
  });
  if (!mode || typeof Element.prototype.animate !== "function") return;
  // The Places panel's leaves Nearby's own first open as it was.
  if (mode !== "places") { try { sessionStorage.setItem(SEEN_KEY, "1"); } catch (error) { /* as above */ } }

  const styles = getComputedStyle(html);
  const token = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  const ms = (name, fallback) => {
    const raw = token(name, "");
    const value = parseFloat(raw);
    if (!Number.isFinite(value)) return fallback;
    return /ms$/.test(raw) ? value : value * 1000;
  };
  const base = ms("--motion-base", 200);
  const slow = ms("--motion-slow", 280);
  const screen = ms("--motion-screen", 380);
  const stagger = ms("--motion-stagger", 60);
  const spread = ms("--motion-entrance", 700);
  const pinTiming = entrancePinTiming(mode, { base, slow, entrance: spread, stagger });
  const easing = token("--ease-out", "cubic-bezier(0.2, 0.7, 0.2, 1)");
  const travel = token("--ease-in-out", "cubic-bezier(0.45, 0, 0.2, 1)");

  const rise = (distance) => [{ translate: `0 ${distance}`, opacity: 0 }, { translate: "0 0", opacity: 1 }];
  // `at` is the earliest moment (ms from the start) a piece may begin; one that appears later begins at once.
  // The Places panel is up already, so only what is in it settles: the heading, then the first rows one after another, over
  // in about half a second. Both the page's own list and the cards that take its place are one piece, so they share a clock.
  const rowStep = stagger / 2;
  const settle = (selector, at, more) => ({ selector, at, duration: slow, frames: rise("var(--space-2)"), ...more });
  const PLACES_PIECES = [
    settle("#inspectorTitle", 0),
    settle("#inspectorType:not(:empty)", rowStep),
    settle([
      "#inspectorBody .towns-index h2",
      "#inspectorBody .towns-index-list > li",
      "#inspectorBody [data-forest-panel] .nearest-list > li",
    ].join(", "), rowStep * 2, { max: PLACES_ROWS_DEALT, step: rowStep }),
    // A town's page: its count tiles, then the story and the cards under them.
    settle("#inspectorBody .town-about:not(.forest-about) .town-stats-list > li", rowStep * 2, { max: PLACES_ROWS_DEALT, step: rowStep }),
    settle("#inspectorBody .town-about:not(.forest-about) > :not(.town-stats)", rowStep * 6, { max: 3, step: rowStep }),
  ];
  const PIECES = mode === "places" ? PLACES_PIECES : [
    // The panel is already on screen in the page as served, so it only moves, never fades.
    // The Christmas robin perched on it rises with it: one piece, so a robin added part-way joins at the same height.
    { selector: "#inspector, .map-stage > .christmas-robin", at: 0, duration: screen, max: 2, frames: [{ translate: "0 var(--space-5)" }, { translate: "0 0" }] },
    ...(mode !== "full" ? [] : [
      // The sign swings on its top edge and settles.
      {
        selector: "#inspectorTitleEmoji:not([hidden]):not(:empty)", at: stagger * 3, duration: screen * 3,
        frames: [
          { rotate: "-16deg", opacity: 0 }, { rotate: "9deg", opacity: 1, offset: 0.4 }, { rotate: "-4deg", offset: 0.7 }, { rotate: "0deg", opacity: 1 },
        ].map((frame) => ({ ...frame, transformOrigin: "50% 0" })),
      },
      { selector: "#inspectorTitle", at: stagger * 6, duration: screen, frames: rise("var(--space-2)") },
      { selector: "#inspectorType:not(:empty)", at: stagger * 8, duration: screen, frames: rise("var(--space-2)") },
      { selector: "#inspectorBody .town-tab.is-on", at: stagger * 11, duration: screen, pseudo: "::before", frames: [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }] },
      { selector: "#inspectorBody .nearest-list:not(.nearby-skel-list) > li", at: stagger * 10, duration: screen, max: ROWS_DEALT, step: stagger * 2, frames: rise("var(--space-3)") },
    ]),
  ];

  const startedAt = performance.now();
  const animations = new Set();
  let map = null; // { at, x, y, reach, end } once the map's cue has run
  let hold = null; // { animations, timer, cue } while the map waits for the reader's first fix
  let done = false;
  let timer = null;

  // One animation on one element. A negative delay joins it part-way (a list rebuilt mid-deal carries on, it does not restart).
  function play(element, frames, { delay, duration, ease = easing, pseudo }) {
    const options = { id: "entrance", delay, duration, easing: ease, fill: "backwards" };
    if (pseudo) options.pseudoElement = pseudo;
    try {
      const animation = element.animate(frames, options);
      animations.add(animation);
      return animation;
    } catch (error) { /* a property or pseudo-element this browser cannot animate: it just appears */ }
    return null;
  }

  const animated = new WeakSet();
  function scan() {
    const now = performance.now();
    for (const piece of PIECES) {
      const found = document.querySelectorAll(piece.selector);
      for (let i = 0; i < found.length && i < (piece.max || 1); i += 1) {
        const element = found[i];
        if (animated.has(element)) continue;
        animated.add(element);
        // Fixed by the first appearance, so a rebuilt element never starts over.
        if (piece.start === undefined) piece.start = Math.max(now, startedAt + piece.at);
        const delay = piece.start + i * (piece.step || 0) - now;
        if (delay + piece.duration <= 0) continue;
        play(element, piece.frames, { delay, duration: piece.duration, pseudo: piece.pseudo });
      }
    }
    settleLater();
  }

  // Ends the entrance once everything it is waiting for has run; until the map and the list have arrived, at the give-up time.
  function settleLater() {
    if (done) return;
    const now = performance.now();
    // Nearby waits for its list; the Places panel for whichever list or tiles its page has.
    const listCame = mode === "short" || (mode === "places" ? PIECES.slice(2) : PIECES.slice(-1)).some((piece) => piece.start !== undefined);
    // The Places panel waits on no map.
    const mapCame = mode === "places" || Boolean(map);
    let end = startedAt + GIVE_UP_MS;
    if (mapCame && listCame) {
      end = map ? map.end : 0;
      for (const piece of PIECES) {
        if (piece.start !== undefined) end = Math.max(end, piece.start + piece.duration + (piece.step || 0) * (piece.max || 0));
      }
    }
    clearTimeout(timer);
    timer = setTimeout(finish, Math.max(0, end - now) + 50);
  }

  const INPUTS = ["pointerdown", "touchstart", "wheel", "keydown"];
  function finish() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (hold) clearTimeout(hold.timer);
    hold = null;
    observer.disconnect();
    INPUTS.forEach((type) => root.removeEventListener(type, finish, true));
    animations.forEach((animation) => animation.cancel());
    animations.clear();
    html.dataset.entrance = "done";
    // One more frame so the map shows its resting pins.
    if (map && typeof root.requestDraw === "function") root.requestDraw();
  }

  html.dataset.entrance = mode;
  const observer = new MutationObserver(scan);
  observer.observe(html, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  INPUTS.forEach((type) => root.addEventListener(type, finish, { capture: true, passive: true }));
  settleLater();

  // --- The map's part ---------------------------------------------------------------------------------------------
  const elapsed = () => (done || !map ? null : performance.now() - map.at);

  // Called by js/app.js when it has asked for the reader's position: the map stays unseen (it still takes taps) until
  // entranceMapRelease, so it is not shown at the stand-in place and then moved. It gives up on its own.
  root.entranceMapHold = (canvases) => {
    if (done || map || hold || mode !== "full") return;
    const unseen = [{ opacity: 0 }, { opacity: 0 }];
    hold = {
      cue: null,
      animations: canvases.filter(Boolean).map((canvas) => play(canvas, unseen, { delay: 0, duration: LOCATION_WAIT_MS })),
      timer: setTimeout(() => root.entranceMapRelease(), LOCATION_WAIT_MS),
    };
  };
  root.entranceMapHolding = () => Boolean(hold);
  // Ends the wait and plays the map's part from the latest cue (if the map has not been framed yet, its cue plays it).
  root.entranceMapRelease = () => {
    if (!hold) return;
    const { animations: held, timer: giveUp, cue } = hold;
    hold = null;
    clearTimeout(giveUp);
    held.forEach((animation) => { if (animation) { animation.cancel(); animations.delete(animation); } });
    if (!cue) return;
    root.entranceMapCue(...cue);
    if (typeof root.requestDraw === "function") root.requestDraw();
  };

  // Called by js/app.js just before the map's first framed paint. `centre` (the reader, or the middle of the walking
  // ring), `width`, `height` and `view` (the part of the map clear of the panel) are canvas pixels.
  root.entranceMapCue = (canvases, centre, width, height, view) => {
    if (done || mode === "places" || map || !width || !height) return;
    if (hold) {
      hold.cue = [canvases, centre, width, height, view];
      return;
    }
    const x = centre ? centre.x : width / 2;
    const y = centre ? centre.y : height / 2;
    map = { at: performance.now(), x, y, reach: Math.hypot(width, height) / 2 };
    map.end = map.at + pinTiming.from + pinTiming.spread + pinTiming.drop;
    // One more frame once the map's part is over, sharp again, even while the list is still awaited.
    setTimeout(() => { if (!done && typeof root.requestDraw === "function") root.requestDraw(); }, map.end - map.at + 30);
    if (mode === "full") {
      // The map spreads out from the reader: a growing round mask on the canvases. A mask, not a clip-path: a clip also
      // takes the covered map out of hit testing, so a drag or tap begun outside the circle would be lost.
      for (const canvas of canvases) {
        if (!canvas) continue;
        const cx = (x / width) * canvas.clientWidth;
        const cy = (y / height) * canvas.clientHeight;
        // The circle reaches the farthest corner of the map in view near the end, so the spread is seen for all of its
        // time; the last step covers what is left under the panel.
        const toCss = canvas.clientWidth / width;
        const reachOf = (box) => Math.max(...[box.x, box.x + box.width].flatMap((left) =>
          [box.y, box.y + box.height].map((top) => Math.hypot(left * toCss - cx, top * toCss - cy))));
        const whole = { x: 0, y: 0, width, height };
        // The mask is solid to 98% of its radius.
        const inView = (2 * reachOf(view || whole)) / 0.98;
        const across = Math.max(inView, (2 * reachOf(whole)) / 0.98);
        const circle = (size) => ({
          maskImage: "radial-gradient(circle closest-side, black 98%, transparent)",
          maskRepeat: "no-repeat",
          maskSize: `${size}px ${size}px`,
          maskPosition: `${cx - size / 2}px ${cy - size / 2}px`,
        });
        play(canvas, [circle(0), { ...circle(inView), offset: 0.9 }, circle(across)], { delay: 0, duration: spread, ease: travel });
      }
    }
    settleLater();
  };
  root.entranceMapRunning = () => { const t = elapsed(); return t !== null && t < map.end - map.at; };
  root.entrancePinState = (point) => {
    const t = elapsed();
    if (t === null) return null;
    const state = entrancePin(Math.hypot(point.x - map.x, point.y - map.y) / map.reach, t, pinTiming);
    return { alpha: state.alpha, lift: state.lift * PIN_LIFT_PX };
  };
  // The reader's dot sends out two ripples: how far each has got (0 to 1); none once they are gone.
  root.entranceRipples = () => {
    const t = elapsed();
    if (t === null || mode !== "full") return [];
    return [0, 1].map((i) => (t - screen - i * stagger * 6) / (slow * 3)).filter((p) => p > 0 && p < 1);
  };
  root.entranceFinish = finish;
})(typeof window !== "undefined" ? window : globalThis);
