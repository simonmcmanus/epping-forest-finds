// The Christmas robin: from 24 December to 5 January a small robin flies in to the top edge of the Nearby panel while
// light snow falls once over the map. It only perches where nothing on screen is under or near it: it moves left along
// the same edge, or stays hidden until a spot is clear. Every now and then it hops from its perch to the panel title, pecks the lettering
// and hops back (never with reduced motion). All movement is CSS (css/map-ui.css); only the visits' timing and the
// title's measured position are here. Outside those days nothing is added to the page. Loaded before app.js, which starts it.

const CHRISTMAS_ROBIN_SEEN_KEY = "ff-christmas-robin-seen"; // sessionStorage: the flight and snow have played
const CHRISTMAS_ROBIN_FLAKES = 28;
const CHRISTMAS_ROBIN_FIRST_VISIT_MS = 8000; // after it has settled
const CHRISTMAS_ROBIN_VISIT_GAPS_MS = [31000, 26000, 38000]; // then in turn, from the end of the last one
// What the robin must not sit on or beside, besides text: things to press or read into, pictures, and framed boxes.
const CHRISTMAS_ROBIN_CONTROLS = 'button, a[href], input, select, textarea, summary, label, img, svg, video, [role="button"], [role="link"], [role="slider"], [role="switch"], [role="checkbox"], [role="tab"]';
const CHRISTMAS_ROBIN_IGNORED = ".christmas-robin, .christmas-snow, canvas, script, style, noscript, template";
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

let christmasRobin = null; // { button, panel, unwatch, hidden, timer, visits, visit: { frame } | null }

// The part of an element's box that its scrolling or clipping ancestors leave showing.
function christmasRobinShown(el, rect) {
  let { left, top, right, bottom } = rect;
  for (let at = el; at && at !== document.body; at = at.parentElement) {
    const style = getComputedStyle(at);
    if (style.overflow !== "visible") {
      const box = at.getBoundingClientRect();
      left = Math.max(left, box.left);
      top = Math.max(top, box.top);
      right = Math.min(right, box.right);
      bottom = Math.min(bottom, box.bottom);
    }
    if (style.position === "fixed") break;
  }
  return { left, top, right, bottom };
}

// A card, banner or bar: a border all round, or a filled box with rounded corners or a shadow.
function christmasRobinFramed(style) {
  const clear = (colour) => colour === "transparent" || /,\s*0\)$/.test(colour);
  const bordered = ["Top", "Right", "Bottom", "Left"].every((side) => parseFloat(style[`border${side}Width`]) > 0 && !clear(style[`border${side}Color`]));
  return bordered || (!clear(style.backgroundColor) && (parseFloat(style.borderTopLeftRadius) > 0 || style.boxShadow !== "none"));
}

// The boxes (viewport pixels) of everything on screen inside `region` that the robin must keep off: controls, pictures,
// framed boxes and the lines of visible text themselves (marked `text`). The panel and what holds it are its ground, not obstacles.
function christmasRobinObstacles(region, panel, skip = null) {
  const found = [];
  const range = document.createRange();
  const add = (el, rect, style, text = false) => {
    if (!boxesOverlap(rect, region)) return;
    const shown = christmasRobinShown(el, rect);
    if (shown.right - shown.left < 2 || shown.bottom - shown.top < 2 || !boxesOverlap(shown, region)) return;
    // Behind something else (rows scrolled under the header, the map's furniture under the sheet) is not on screen.
    if (style.pointerEvents !== "none") {
      const x = (Math.max(shown.left, region.left) + Math.min(shown.right, region.right)) / 2;
      const y = (Math.max(shown.top, region.top) + Math.min(shown.bottom, region.bottom)) / 2;
      const hit = document.elementsFromPoint(x, y).find((node) => !node.closest(".christmas-robin"));
      if (hit && !el.contains(hit) && !hit.contains(el)) return;
    }
    found.push(Object.assign(shown, { text }));
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (el) => (el.matches(CHRISTMAS_ROBIN_IGNORED) || el === skip ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let el = /** @type {Element | null} */ (walker.nextNode()); el; el = /** @type {Element | null} */ (walker.nextNode())) {
    const rect = el.getBoundingClientRect();
    if (rect.width && !boxesOverlap(rect, region)) continue;
    const style = getComputedStyle(el);
    if (style.visibility !== "visible" || style.display === "none") continue;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, checkOpacity: true })) continue;
    if (!el.contains(panel) && (el.matches(CHRISTMAS_ROBIN_CONTROLS) || christmasRobinFramed(style))) add(el, rect, style);
    if (el.closest("svg")) continue;
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) add(el, line, style, true);
    }
  }
  return found;
}

// Puts the robin on the panel's edge: its usual place on the right, else the first clear spot to the left of it, else
// hidden (is-blocked). --robin-top and --robin-right are what css/map-ui.css positions it from.
function christmasRobinPlace() {
  if (!christmasRobin) return;
  const { button, panel } = christmasRobin;
  const usual = panel.offsetLeft + panel.offsetWidth;
  button.style.setProperty("--robin-top", `${panel.offsetTop}px`);
  button.style.setProperty("--robin-right", `${usual}px`);
  button.classList.toggle("is-crowded", panel.offsetTop < button.offsetHeight); // no room above a full-height sheet
  let blocked = false;
  if (panel.matches(".nearby-overview.is-forest-nearby:not(.minimized)") && !button.classList.contains("is-crowded")) {
    const clearance = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--space-2")) || 0;
    const ground = panel.getBoundingClientRect(); // where the panel is drawn, so its entrance rise is allowed for
    const width = button.offsetWidth;
    const inset = panel.offsetLeft + panel.offsetWidth - button.offsetLeft - width;
    const start = ground.right - inset - width;
    const top = ground.top + button.offsetTop - panel.offsetTop;
    const band = { left: ground.left - clearance, right: ground.right, top: top - clearance, bottom: top + button.offsetHeight + clearance };
    // Things to press and framed boxes get clear space round the button; lettering only must not be under the drawn bird
    // (as wide as the button, standing on its bottom edge), so a title set a little wider does not send it away.
    const drawn = top + button.offsetHeight - button.querySelector("svg").height.baseVal.value;
    const obstacles = christmasRobinObstacles(band, panel).filter((box) => !box.text || (box.bottom > drawn && box.top < top + button.offsetHeight));
    const gap = (box) => (box.text ? 0 : clearance);
    let left = start;
    for (let hit; left >= ground.left + inset && (hit = obstacles.find((box) => box.left < left + width + gap(box) && box.right > left - gap(box)));) {
      left = hit.left - gap(hit) - width;
    }
    blocked = left < ground.left + inset;
    if (!blocked && left < start) button.style.setProperty("--robin-right", `${usual - (start - left)}px`);
  }
  if (blocked && document.activeElement === button) document.getElementById("mapCanvas")?.focus({ preventScroll: true });
  button.classList.toggle("is-blocked", blocked);
}

// Looks again whenever the layout can have changed, at most once a frame. Returns what stops the watching.
function christmasRobinWatchLayout(panel) {
  let frame = 0;
  const check = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; christmasRobinPlace(); }); };
  const elsewhere = (node) => !(node instanceof Element ? node : node.parentElement)?.closest(".christmas-robin, .christmas-snow");
  const listeners = new AbortController();
  const options = { capture: true, passive: true, signal: listeners.signal };
  for (const type of ["transitionend", "transitioncancel", "animationend", "scroll"]) {
    document.addEventListener(type, (event) => { if (!(event.target instanceof Element) || elsewhere(event.target)) check(); }, options);
  }
  window.addEventListener("resize", check, options);
  const mutations = new MutationObserver((records) => { if (records.some((record) => elsewhere(record.target))) check(); });
  mutations.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open"] });
  // Placed at once on a size change, so it stays on the edge while the panel is dragged or glides.
  const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(christmasRobinPlace) : null;
  sizes?.observe(panel);
  // The first-load rise is not a CSS animation, so it sends no event when it ends.
  for (const rise of panel.getAnimations?.() || []) rise.finished.then(check, () => {});
  document.fonts?.ready.then(check);
  return () => {
    cancelAnimationFrame(frame);
    listeners.abort();
    mutations.disconnect();
    sizes?.disconnect();
  };
}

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
  const robin = christmasRobin;
  const { button, panel } = robin;
  const title = panel.querySelector("#inspectorTitle");
  const end = title && christmasRobinMayVisit(christmasRobin) ? christmasRobinTitleEnd(title) : null;
  const under = end && document.elementFromPoint(end.right - 3, end.y);
  // The bird lands to the right of the last letter, so it needs that much of the panel there.
  const flight = button.querySelector(".christmas-robin-flight").getBoundingClientRect();
  const left = end && end.right - CHRISTMAS_ROBIN_PECK_TIP.x - 3;
  const top = end && end.y - CHRISTMAS_ROBIN_PECK_TIP.y;
  if (!under || !title.contains(under) || left + flight.width > panel.getBoundingClientRect().right
    || christmasRobinObstacles({ left, top, right: left + flight.width, bottom: top + flight.height }, panel, title).length) {
    christmasRobinScheduleNext();
    return;
  }
  // Turned away by a tap: it turns back on the perch and only then sets off, so it never mirrors in mid air.
  if (button.classList.contains("is-turned")) {
    button.classList.remove("is-turned");
    const turning = button.querySelector(".christmas-robin-face").getAnimations();
    Promise.allSettled(turning.map((turn) => turn.finished)).then(() => {
      if (christmasRobin === robin && !robin.visit) christmasRobinVisit();
    });
    return;
  }
  button.style.setProperty("--robin-visit-x", `${left - flight.left}px`);
  button.style.setProperty("--robin-visit-y", `${top - flight.top}px`);
  button.classList.add("is-visiting");
  // Where the title is from the perch: if that changes, or the robin should no longer be out, the visit is over.
  const offset = () => {
    const now = christmasRobinTitleEnd(title);
    const perch = button.getBoundingClientRect();
    return now && { x: now.right - perch.left, y: now.y - perch.top };
  };
  const from = offset();
  const watch = () => {
    const now = offset();
    // 4px: a small settle of the layout is not the title moving.
    if (!now || Math.abs(now.x - from.x) > 4 || Math.abs(now.y - from.y) > 4 || !christmasRobinMayVisit(christmasRobin)) {
      christmasRobinEndVisit();
      return;
    }
    christmasRobin.visit.frame = requestAnimationFrame(watch);
  };
  christmasRobin.visit = { frame: requestAnimationFrame(watch) };
}

// Back on the perch at once. Also the normal end, when the hop back has finished.
function christmasRobinEndVisit() {
  const visit = christmasRobin?.visit;
  if (!visit) return;
  cancelAnimationFrame(visit.frame);
  christmasRobin.visit = null;
  christmasRobin.button.classList.remove("is-visiting");
  christmasRobinScheduleNext();
}

function removeChristmasRobin() {
  if (!christmasRobin) return;
  christmasRobinEndVisit();
  clearTimeout(christmasRobin.timer);
  document.removeEventListener("visibilitychange", christmasRobin.hidden);
  christmasRobin.unwatch();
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
  // The panel clips its own content, so the robin is its sibling and follows its box (christmasRobinPlace).
  stage.append(button);
  const hidden = () => { if (document.visibilityState !== "visible") christmasRobinEndVisit(); };
  document.addEventListener("visibilitychange", hidden);
  christmasRobin = { button, panel, unwatch: () => {}, hidden, timer: 0, visits: 0, visit: null };
  christmasRobinPlace(); // before its first frame, so a flight never starts from a spot that is taken
  christmasRobin.unwatch = christmasRobinWatchLayout(panel);
  if (!button.classList.contains("is-arriving")) settled();
}
