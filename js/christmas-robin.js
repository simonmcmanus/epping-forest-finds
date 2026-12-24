// The Christmas robin: from 24 December to 5 January a small robin flies in to the top edge of the Nearby panel while
// light snow falls once over the map. Every now and then it hops from its perch to the panel title, pecks the lettering
// and hops back (never with reduced motion). All movement is CSS (css/map-ui.css); only the visits' timing and the
// title's measured position are here. Outside those days nothing is added to the page. Loaded before app.js, which starts it.

const CHRISTMAS_ROBIN_SEEN_KEY = "ff-christmas-robin-seen"; // sessionStorage: the flight and snow have played
const CHRISTMAS_ROBIN_FLAKES = 28;
const CHRISTMAS_ROBIN_FIRST_VISIT_MS = 8000; // after it has settled
const CHRISTMAS_ROBIN_VISIT_GAPS_MS = [31000, 26000, 38000]; // then in turn, from the end of the last one
// Where the artwork's beak tip is, from its top left corner, when the head is fully down (the peck keyframes).
const CHRISTMAS_ROBIN_PECK_TIP = { x: -7, y: 24 };
// The same blocking cards css/map-ui.css holds the arrival for.
const CHRISTMAS_ROBIN_BLOCKERS = '.onboarding-overlay:not([hidden]), [role="dialog"][aria-modal="true"]:not([hidden]), dialog[open]';

// 24 December to 5 January inclusive, by the device's local date, every year.
function christmasRobinSeason(date = new Date()) {
  const month = date.getMonth();
  const day = date.getDate();
  return (month === 11 && day >= 24) || (month === 0 && day <= 5);
}

// Original artwork: a round brown robin with a red breast, standing with its feet on the bottom edge,
// facing left (into the screen): the paths are drawn facing right and the outer group mirrors them.
const CHRISTMAS_ROBIN_SVG = `<svg viewBox="0 0 44 40" width="44" height="40" aria-hidden="true" focusable="false">
<g transform="matrix(-1 0 0 1 44 0)">
<g stroke="#4a3422" stroke-width="1.6" stroke-linecap="round" fill="none"><path d="M19 33v6m-3 0h6M27 33v6m-3 0h6"/></g>
<g class="christmas-robin-body">
<path fill="#6b4a2f" d="M14 24 2 17c-1 4 2 10 11 13z"/>
<path fill="#7d5636" d="M11 24c0-8 7-13 14-13 1-5 5-8 9-7 4 1 6 5 5 9 0 12-6 21-16 21-7 0-12-4-12-10z"/>
<path fill="#d9482f" d="M39 12c0 12-5 20-14 21-4-3-4-10 1-14 3-2 6-3 6-7 1-3 7-3 7 0z"/>
<path fill="#e9ddc8" d="M25 33c-6 1-11-2-12-6 5 0 9 1 12 6z"/>
<path class="christmas-robin-wing" fill="#5c3f28" d="M14 21c6-4 13-2 14 3-4 5-12 4-14-3z"/>
<path class="christmas-robin-beak" fill="#e0a526" d="m38 10 6 2-6 3z"/>
<circle cx="33" cy="10" r="2" fill="#1d1712"/><circle cx="33.6" cy="9.4" r=".7" fill="#fff"/>
</g></g></svg>`;

// The robin itself: a button holding the artwork. Also drawn by the design-system guide.
function christmasRobinElement() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "christmas-robin";
  button.setAttribute("aria-label", "Christmas robin");
  button.innerHTML = `<span class="christmas-robin-flight"><span class="christmas-robin-hop"><span class="christmas-robin-face">${CHRISTMAS_ROBIN_SVG}</span></span></span>`;
  return button;
}

function christmasRobinTap(button) {
  button.classList.remove("is-arriving", "is-hopping");
  void button.offsetWidth; // a tap during a hop starts it again
  button.classList.toggle("is-turned");
  button.classList.add("is-hopping");
}

function christmasSnowFall(stage) {
  const layer = document.createElement("div");
  layer.className = "christmas-snow";
  layer.setAttribute("aria-hidden", "true");
  for (let i = 0; i < CHRISTMAS_ROBIN_FLAKES; i += 1) {
    const flake = document.createElement("i");
    // Spread across the width, with staggered starts, sizes and drift (fixed steps, so no randomness).
    flake.style.left = `${(i * 37) % 100}%`;
    flake.style.setProperty("--flake-delay", String(((i * 5) % 28) / 50));
    flake.style.setProperty("--flake-drift", String((i % 5) - 2));
    flake.style.setProperty("--flake-scale", String(0.6 + (i % 4) * 0.2));
    layer.append(flake);
  }
  stage.append(layer);
  const falls = typeof layer.getAnimations === "function" ? layer.getAnimations({ subtree: true }) : [];
  Promise.allSettled(falls.map((fall) => fall.finished)).then(() => layer.remove());
}

let christmasRobin = null; // { button, panel, observer, place, hidden, timer, visits, visit: { title, frame } | null }

function christmasRobinSeen() {
  try { return sessionStorage.getItem(CHRISTMAS_ROBIN_SEEN_KEY) === "1"; } catch { return false; }
}

// The end of the title's first line: its right edge and the height the beak aims for.
function christmasRobinTitleEnd(title) {
  const range = document.createRange();
  range.selectNodeContents(title);
  const rects = [...range.getClientRects()].filter((rect) => rect.width > 1);
  if (!rects.length) return null;
  const top = Math.min(...rects.map((rect) => rect.top));
  const line = rects.filter((rect) => rect.top - top < rect.height / 2);
  return { right: Math.max(...line.map((rect) => rect.right)), y: top + line[0].height * 0.4 };
}

function christmasRobinMayVisit({ button, panel }) {
  return document.visibilityState === "visible" && !prefersReducedMotion()
    && !button.classList.contains("is-arriving") && !button.classList.contains("is-hopping")
    && !panel.classList.contains("is-dragging") && getComputedStyle(button).visibility === "visible"
    && !document.querySelector(CHRISTMAS_ROBIN_BLOCKERS);
}

function christmasRobinSchedule(ms) {
  clearTimeout(christmasRobin.timer);
  christmasRobin.timer = setTimeout(christmasRobinVisit, ms);
}

function christmasRobinScheduleNext() {
  christmasRobinSchedule(CHRISTMAS_ROBIN_VISIT_GAPS_MS[christmasRobin.visits++ % CHRISTMAS_ROBIN_VISIT_GAPS_MS.length]);
}

// One hop to the title and back. Skipped, not queued, when the robin or the title is not in plain view.
function christmasRobinVisit() {
  const { button, panel } = christmasRobin;
  const title = panel.querySelector("#inspectorTitle");
  const end = title && christmasRobinMayVisit(christmasRobin) ? christmasRobinTitleEnd(title) : null;
  const under = end && document.elementFromPoint(end.right - 3, end.y);
  // The bird lands to the right of the last letter, so it needs that much of the panel there.
  const flight = button.querySelector(".christmas-robin-flight").getBoundingClientRect();
  const left = end && end.right - CHRISTMAS_ROBIN_PECK_TIP.x - 3;
  if (!under || !title.contains(under) || left + flight.width > panel.getBoundingClientRect().right) {
    christmasRobinScheduleNext();
    return;
  }
  button.style.setProperty("--robin-visit-x", `${left - flight.left}px`);
  button.style.setProperty("--robin-visit-y", `${end.y - CHRISTMAS_ROBIN_PECK_TIP.y - flight.top}px`);
  button.classList.add("is-visiting");
  title.classList.add("is-robin-pecked");
  // Where the title is from the perch: if that changes, or the robin should no longer be out, the visit is over.
  const offset = () => {
    const now = christmasRobinTitleEnd(title);
    const perch = button.getBoundingClientRect();
    return now && { x: now.right - perch.left, y: now.y - perch.top };
  };
  const from = offset();
  const watch = () => {
    const now = offset();
    // 4px: the title's own nudge moves it by less.
    if (!now || Math.abs(now.x - from.x) > 4 || Math.abs(now.y - from.y) > 4 || !christmasRobinMayVisit(christmasRobin)) {
      christmasRobinEndVisit();
      return;
    }
    christmasRobin.visit.frame = requestAnimationFrame(watch);
  };
  christmasRobin.visit = { title, frame: requestAnimationFrame(watch) };
}

// Back on the perch at once. Also the normal end, when the hop back has finished.
function christmasRobinEndVisit() {
  const visit = christmasRobin?.visit;
  if (!visit) return;
  cancelAnimationFrame(visit.frame);
  christmasRobin.visit = null;
  christmasRobin.button.classList.remove("is-visiting");
  visit.title.classList.remove("is-robin-pecked");
  christmasRobinScheduleNext();
}

function removeChristmasRobin() {
  if (!christmasRobin) return;
  christmasRobinEndVisit();
  clearTimeout(christmasRobin.timer);
  document.removeEventListener("visibilitychange", christmasRobin.hidden);
  christmasRobin.observer?.disconnect();
  window.removeEventListener("resize", christmasRobin.place);
  christmasRobin.button.remove();
  document.querySelector(".christmas-snow")?.remove();
  christmasRobin = null;
}

// Adds or removes the robin to match today's date. Safe to call again (boot, and each return to the foreground).
function syncChristmasRobin(panel, now = new Date()) {
  // Automated browsers are left without it unless a test asks: the rest of the suite runs on the real date, and its
  // screenshots must not change for two weeks a year.
  const automated = navigator.webdriver && !window.__ffChristmasRobinOn;
  if (!panel?.parentElement || automated || !christmasRobinSeason(now)) { removeChristmasRobin(); return; }
  if (christmasRobin) return;
  const stage = panel.parentElement;
  const button = christmasRobinElement();
  if (!christmasRobinSeen() && !prefersReducedMotion()) button.classList.add("is-arriving");
  const settled = () => christmasRobinSchedule(CHRISTMAS_ROBIN_FIRST_VISIT_MS);
  button.addEventListener("click", () => {
    const arriving = button.classList.contains("is-arriving");
    christmasRobinEndVisit();
    christmasRobinTap(button);
    if (arriving) settled(); // the tap cut the arrival short
  });
  // The flight starts the first time the robin is on screen (CSS), and the snow and the session mark go with it.
  button.addEventListener("animationstart", (event) => {
    if (event.animationName !== "christmas-robin-fly" || christmasRobinSeen()) return;
    try { sessionStorage.setItem(CHRISTMAS_ROBIN_SEEN_KEY, "1"); } catch { /* it may play again after a reload */ }
    christmasSnowFall(stage);
  });
  button.addEventListener("animationend", (event) => {
    if (event.animationName === "christmas-robin-peck" && button.classList.contains("is-arriving")) {
      button.classList.remove("is-arriving");
      settled();
    }
    if (event.animationName === "christmas-robin-visit-back") christmasRobinEndVisit();
    if (event.animationName === "christmas-robin-hop") button.classList.remove("is-hopping");
  });
  // The panel clips its own content, so the robin is its sibling and follows its box (drag, resize, height glide).
  const place = () => {
    button.style.setProperty("--robin-top", `${panel.offsetTop}px`);
    button.style.setProperty("--robin-right", `${panel.offsetLeft + panel.offsetWidth}px`);
    button.classList.toggle("is-crowded", panel.offsetTop < button.offsetHeight); // no room above a full-height sheet
  };
  stage.append(button);
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
  observer?.observe(panel);
  window.addEventListener("resize", place);
  const hidden = () => { if (document.visibilityState !== "visible") christmasRobinEndVisit(); };
  document.addEventListener("visibilitychange", hidden);
  christmasRobin = { button, panel, observer, place, hidden, timer: 0, visits: 0, visit: null };
  place();
  if (!button.classList.contains("is-arriving")) settled();
}
