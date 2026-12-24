// The town entrances (spec/spec-data-rendering.md "Town entrances"): the towns map's boundary and swinging crests, a town page's
// swinging header crest and counting About tiles. Each plays once per session, lasts --motion-town-entrance, is finished by any input and
// does no work afterwards. Reduced motion never starts one. Loaded before js/app.js; the pose maths is pure (test/town-entrance.test.js).

const ENTRANCE_STORAGE_KEY = "ff-entrances-v1";
// Fractions of the whole entrance.
const BOUNDARY_DRAW_END = 0.45;
const BOUNDARY_FADE_FROM = 0.7;
const CREST_FIRST_AT = 0.3;
const CREST_LAST_AT = 0.6;
const CREST_DURATION = 0.4;
const PILL_LAG = 0.1;
const PILL_DURATION = 0.3;
const CREST_SWING_RADIANS = 0.3;
// How long (as a fraction) the towns map waits for the crest art before starting without it.
const ENTRANCE_ART_WAIT = 0.4;

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const easeOutCubicEntrance = (p) => 1 - (1 - p) ** 3;

// { slug: turn } with the northernmost town first. Borders are [lon, lat] points.
function townCrestOrder(towns) {
  const latitude = (town) => town.border.reduce((sum, point) => sum + point[1], 0) / town.border.length;
  return Object.fromEntries([...towns].sort((a, b) => latitude(b) - latitude(a)).map((town, index) => [town.slug, index]));
}

// The crest at turn `index` of `count`, at entrance progress t: `rise` is how far above its place (1 = the whole drop), `angle`
// the swing in radians about its top, then the name pill following (`pillShift` 1 = fully tucked back towards the crest).
function townCrestPose(index, count, t) {
  const startAt = CREST_FIRST_AT + (count > 1 ? (CREST_LAST_AT - CREST_FIRST_AT) * (index / (count - 1)) : 0);
  // Rounded so float error never leaves the last crest a hair short of rest.
  const progress = (from, duration) => clamp01(Math.round(((t - from) / duration) * 1e6) / 1e6);
  const p = progress(startAt, CREST_DURATION);
  const pill = progress(startAt + PILL_LAG, PILL_DURATION);
  return {
    alpha: clamp01(p / 0.25),
    rise: (1 - clamp01(p / 0.4)) ** 2,
    angle: p >= 1 ? 0 : CREST_SWING_RADIANS * (1 - p) ** 2 * Math.cos(p * Math.PI * 3),
    pillAlpha: pill,
    pillShift: (1 - pill) ** 3,
  };
}

function townBoundaryPose(t) {
  return {
    draw: easeOutCubicEntrance(clamp01(t / BOUNDARY_DRAW_END)),
    alpha: 1 - clamp01((t - BOUNDARY_FADE_FROM) / (1 - BOUNDARY_FADE_FROM)),
  };
}

function countUpValue(final, p) {
  return Math.round(final * easeOutCubicEntrance(clamp01(p)));
}

// claim(id): true when this page may play `id` -- it is new to the session, or this page already claimed it (a re-render carries on).
function createEntranceLedger(storage) {
  const claimed = new Set();
  return function claim(id) {
    if (claimed.has(id)) return true;
    let seen = [];
    try { seen = JSON.parse(storage.getItem(ENTRANCE_STORAGE_KEY)) || []; } catch { /* storage blocked: once per page */ }
    if (seen.includes(id)) return false;
    claimed.add(id);
    try { storage.setItem(ENTRANCE_STORAGE_KEY, JSON.stringify([...seen, id])); } catch { /* storage blocked */ }
    return true;
  };
}

// --- Browser side ---------------------------------------------------------------------------------------------------
let entranceLedger = null;
function claimEntrance(id) {
  if (!entranceLedger) {
    let storage = null;
    try { storage = window.sessionStorage; } catch { /* blocked */ }
    entranceLedger = createEntranceLedger(storage);
  }
  return entranceLedger(id);
}

function entranceMotionAllowed() {
  return typeof requestAnimationFrame === "function" && typeof matchMedia === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function entranceDurationMs() {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--motion-town-entrance").trim();
  const value = parseFloat(raw);
  if (!(value > 0)) return 1500;
  return raw.endsWith("ms") ? value : value * 1000;
}

// Runs `finish` on the first tap, key or wheel. Returns a function that takes the listeners off again. Never stops the event.
function onFirstInput(finish) {
  const types = ["pointerdown", "keydown", "wheel", "touchstart"];
  const off = () => types.forEach((type) => window.removeEventListener(type, run, true));
  function run() { off(); finish(); }
  types.forEach((type) => window.addEventListener(type, run, { capture: true, passive: true }));
  return off;
}

// The towns map. The renderer asks for the progress on each frame it draws; `ready` says the forest and crest art are in hand.
const townMapEntrance = { phase: "idle", since: 0, start: 0, off: null };

function townMapEntranceState() {
  const { phase, start } = townMapEntrance;
  return { phase, t: phase === "running" ? clamp01((performance.now() - start) / entranceDurationMs()) : phase === "done" ? 1 : 0 };
}

// null = draw the finished map; otherwise 0..1.
function townMapEntranceProgress(ready) {
  const entrance = townMapEntrance;
  if (entrance.phase === "done") return null;
  if (entrance.phase === "idle") {
    if (!entranceMotionAllowed() || !claimEntrance("towns-map")) { entrance.phase = "done"; return null; }
    entrance.phase = "waiting";
    entrance.since = performance.now();
    entrance.off = onFirstInput(finishTownMapEntrance);
    const tick = () => {
      if (entrance.phase === "done") return;
      requestDraw();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  const duration = entranceDurationMs();
  if (entrance.phase === "waiting") {
    if (!ready && performance.now() - entrance.since < duration * ENTRANCE_ART_WAIT) return 0;
    entrance.phase = "running";
    entrance.start = performance.now();
  }
  const t = (performance.now() - entrance.start) / duration;
  if (t < 1) return Math.max(0, t);
  finishTownMapEntrance();
  return null;
}

// Ends a towns map entrance that has started (input, the end of its time, or leaving the map).
function finishTownMapEntrance() {
  if (townMapEntrance.phase === "idle" || townMapEntrance.phase === "done") return;
  townMapEntrance.phase = "done";
  if (townMapEntrance.off) townMapEntrance.off();
  requestDraw();
}

// The town header crest: true while this page load may swing it. The first claim also arms "any input finishes it" for the
// swing and the About entrance beside it.
const townCrestArmed = new Set();
function claimTownCrestSwing(slug) {
  if (!entranceMotionAllowed() || !claimEntrance(`town-crest:${slug}`)) return false;
  if (!townCrestArmed.has(slug)) {
    townCrestArmed.add(slug);
    const off = onFirstInput(() => {
      document.getAnimations().filter((a) => /^town-(crest|about)-/.test(a.animationName || "")).forEach((a) => a.finish());
    });
    setTimeout(off, entranceDurationMs() * 2);
  }
  return true;
}

// The About tiles' numbers count up from 0. The real number stays in the tile (what assistive tech reads, and what sets its width);
// the moving one is an aria-hidden copy over it. A redraw mid-count is picked up on the next frame and carries on.
const townCountsStarted = new Set();
function startTownCountUp(slug) {
  if (townCountsStarted.has(slug) || !entranceMotionAllowed() || !claimEntrance(`town-counts:${slug}`)) return;
  townCountsStarted.add(slug);
  const duration = entranceDurationMs();
  const armed = performance.now();
  let start = 0;
  let done = false;
  const tiles = () => [...document.querySelectorAll(".town-about .town-stat-count")].filter((el) => !el.closest(".inspector-screen-ghost, [data-tab-slide-layer]"));
  const settle = () => {
    if (done) return;
    done = true;
    off();
    document.querySelectorAll(".town-stat-count-live").forEach((live) => { live.parentElement.classList.remove("is-counting"); live.remove(); });
  };
  const off = onFirstInput(settle);
  const tick = () => {
    if (done) return;
    const found = tiles();
    const now = performance.now();
    if (found.length && !start) start = now;
    const p = start ? (now - start) / duration : 0;
    if (p >= 1 || (!start && now - armed >= duration)) { settle(); return; }
    for (const el of found) {
      let live = el.querySelector(".town-stat-count-live");
      if (!live) {
        if (!/^[\d,]+$/.test(el.textContent)) continue;
        live = document.createElement("span");
        live.className = "town-stat-count-live";
        live.setAttribute("aria-hidden", "true");
        live.dataset.final = el.textContent.replace(/,/g, "");
        el.classList.add("is-counting");
        el.appendChild(live);
      }
      live.textContent = countUpValue(Number(live.dataset.final), p).toLocaleString("en-GB");
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

if (typeof module !== "undefined") {
  module.exports = { townCrestOrder, townCrestPose, townBoundaryPose, countUpValue, createEntranceLedger };
}
