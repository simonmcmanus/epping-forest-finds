// The shared tab strip: Places | Walks under Explore, About | Nearby | Walks on a town (its own order, TOWN_SECTION_TABS): one markup function for every surface that shows it (the forest /places/ page,
// a town page and its Nearby and Walks tabs, and /walks). Global Nearby has no second tab strip. Each tab is a link (a tab is an address).
// The homepage (index.html) is a separate marketing surface and has no section tabs. The markup function is pure (no DOM, no network, no app state); installSectionTabSlide below is the one browser-side motion.

const SECTION_TABS = [
  { key: "places", label: "Places" },
  { key: "walks", label: "Walks" },
];

// A town's strip reads About | Nearby | Walks (About is the town's own page, key "places"), not the forest order.
const TOWN_SECTION_TABS = [
  { key: "places", label: "About" },
  { key: "nearby", label: "Nearby" },
  { key: "walks", label: "Walks" },
];

/**
 * { current: "places" | "nearby" | "walks", hrefs: { places, nearby, walks }, label (the nav's aria-label), walks (false leaves the
 * Walks tab out), tabs (the order: SECTION_TABS for the forest, TOWN_SECTION_TABS for a town), scope ("forest" marks the forest-wide strip, whose Explore pages are one place under a shared header), escape (escapeHtml), extra (optional attributes for the Walks link) }.
 */
function sectionTabsMarkup({ current, hrefs, label, walks = true, escape, walksAttrs = "", nearbyAttrs = "", placesAttrs = "", placesLabel = "", scope = "", tabs: order = SECTION_TABS }) {
  // Without Walks there is nothing to switch between in Explore. Global Nearby is a primary
  // destination of its own, so it never has a forest section strip.
  if (order === SECTION_TABS && (!walks || current === "nearby")) return "";
  const tabs = order.filter((tab) => walks || tab.key !== "walks").map((tab) => {
    const on = tab.key === current;
    const attrs = tab.key === "walks" ? walksAttrs : tab.key === "nearby" ? nearbyAttrs : on ? "" : placesAttrs;
    const extra = attrs ? ` ${attrs}` : "";
    return `<a class="town-tab${on ? " is-on" : ""}" href="${escape(hrefs[tab.key])}"${extra} data-town-tab="${tab.key}"${on ? ' aria-current="page"' : ""}>${escape(tab.key === "places" && placesLabel ? placesLabel : tab.label)}</a>`;
  });
  return `<nav class="town-tabs"${scope ? ` data-tab-scope="${escape(scope)}"` : ""} aria-label="${escape(label)}">${tabs.join("")}</nav>`;
}

/** The tab a rendered strip marks as current (its `data-town-tab`), or null when the root holds no strip. */
function sectionTabKeyIn(root) {
  const on = root && root.querySelector && root.querySelector(".town-tabs [aria-current]");
  return on ? on.getAttribute("data-town-tab") : null;
}

/**
 * Whether replacing the screen `before` with `after` is a swap between two screens of the same place that both show the shared strip.
 * Such a swap never moves the whole panel (header and strip included); the content slide (installSectionTabSlide) handles real tab
 * changes. The strip may already mark the new tab in `before` (the content slide fires on the body mutation first), so the keys are not compared.
 */
function isSectionTabSwitch(before, after, titles = null) {
  const from = sectionTabKeyIn(before);
  const to = sectionTabKeyIn(after);
  if (!(from && to)) return false;
  // Only within one place: the two strips must link to the same addresses. A town's About page and its category pages share the
  // town's strip but are separate screens (their titles differ), so the title must agree too; only the forest-wide strip (data-tab-scope="forest")
  // is one place under one header (Places and Walks both read "Epping Forest Finds").
  const hrefsOf = (root) => Array.from(root.querySelectorAll ? root.querySelectorAll(".town-tabs a") : []).map((a) => a.getAttribute("href") || "");
  const forestStrip = (root) => { const nav = root.querySelector && root.querySelector(".town-tabs"); return Boolean(nav && nav.getAttribute("data-tab-scope") === "forest"); };
  const fromHrefs = hrefsOf(before);
  const toHrefs = hrefsOf(after);
  if (fromHrefs.length && toHrefs.length && fromHrefs.every(Boolean) && toHrefs.every(Boolean)) {
    if (!(fromHrefs.length === toHrefs.length && fromHrefs.every((href, i) => href === toHrefs[i]))) return false;
    if (forestStrip(before) && forestStrip(after)) return true;
  }
  // Fallback: the header must name the same place (a town's Nearby back to the forest Places is a screen change).
  // The live header sits outside the screen (js/inspector.js captureScreenSnapshot keeps the outgoing title), so the app passes both titles.
  if (titles) return String(titles.before || "").trim() === String(titles.after || "").trim();
  const titleOf = (root) => {
    // The h1 alone: the header also holds chips and buttons (Sign out) that differ per tab.
    const title = root.querySelector && root.querySelector(".inspector-title-section h1");
    return title ? String(title.textContent || "").trim() : "";
  };
  return titleOf(before) === titleOf(after);
}

/** The active indicator bar's box inside a strip: left and width from the strip's left edge, given the strip and tab rects and the bar's inset in its tab. */
function barGeometry(stripRect, tabRect, inset) {
  return { left: tabRect.left - stripRect.left + inset, width: Math.max(0, tabRect.width - inset * 2) };
}

/** Keyframes that slide the bar of a tab (rect `tabRect`, inset `inset`, in a strip at `stripRect`) from the geometry `from` to its own place, as left/right insets so the rounded ends keep their shape. */
function barSlideKeyframes(from, stripRect, tabRect, inset) {
  const own = barGeometry(stripRect, tabRect, inset);
  const tabLeft = tabRect.left - stripRect.left;
  const start = { left: `${from.left - tabLeft}px`, right: `${tabLeft + tabRect.width - (from.left + from.width)}px` };
  return [start, { left: `${inset}px`, right: `${inset}px` }];
}

/**
 * The one tab-switch motion, for every panel that shows the strip: when the current tab changes, the strip (and the panel header
 * above it) stays put while the old content slides out and the new content slides in beside it, as if pushing it out. Watches the
 * panel body, so every view that renders the strip gets it from here and none builds its own. Nothing moves for a first render, a
 * refresh of the same tab or a change of place, and nothing moves under reduced motion. Browser only.
 */
function installSectionTabSlide(body, { reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches } = {}) {
  if (!body || typeof MutationObserver !== "function") return null;
  const stripOf = () => Array.from(body.children).find((child) => child.classList && child.classList.contains("town-tabs")) || null;
  const keyOf = (strip) => {
    const on = strip && strip.querySelector("[aria-current]");
    return on ? on.getAttribute("data-town-tab") : null;
  };
  let seen = keyOf(stripOf());
  const insetOf = (tab) => parseFloat(getComputedStyle(tab, "::before").left) || 0;
  // Where the active bar sits in the live strip; the strip is re-rendered on a tab change, so this is the only memory of the old bar.
  let bar = null;
  const measure = () => {
    const strip = stripOf();
    const tab = strip && strip.querySelector(".is-on");
    bar = tab ? barGeometry(strip.getBoundingClientRect(), tab.getBoundingClientRect(), insetOf(tab)) : null;
  };
  let measureQueued = false;
  measure();
  if (typeof window !== "undefined") window.addEventListener("resize", measure);
  const observer = new MutationObserver((records) => {
    const strip = stripOf();
    const now = keyOf(strip);
    const before = seen;
    seen = now;
    const previousBar = bar;
    // A body re-render that keeps the same tab (a GPS refresh, a list rebuild) only needs the bar remembered for later:
    // measuring it here forced layout of the new list straight after the write, so it waits for the next frame instead.
    if (strip && now && before === now && typeof requestAnimationFrame === "function") {
      if (!measureQueued) { measureQueued = true; requestAnimationFrame(() => { measureQueued = false; measure(); }); }
      return;
    }
    measure();
    if (!strip || !now || !before || before === now || reducedMotion()) return;
    const outgoing = [];
    records.forEach((record) => record.removedNodes.forEach((node) => {
      if (node.nodeType === 1 && !node.isConnected && !node.classList.contains("town-tabs")) outgoing.push(node);
    }));
    const incoming = Array.from(body.children).filter((child) => child !== strip && !child.hasAttribute("data-tab-slide-layer") && child.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_PRECEDING);
    if (!outgoing.length || !incoming.length || typeof strip.animate !== "function") return;
    // Direction follows the strip as drawn (the forest and town strips order their tabs differently).
    const order = Array.from(strip.querySelectorAll("[data-town-tab]")).map((a) => a.getAttribute("data-town-tab"));
    const sign = order.indexOf(now) > order.indexOf(before) ? 1 : -1;
    const timing = { duration: typeof motionToken === "function" ? motionToken("--motion-slow", 280) : 280, easing: typeof motionToken === "function" ? motionToken("--ease-out", "cubic-bezier(0.2, 0.7, 0.2, 1)") : "cubic-bezier(0.2, 0.7, 0.2, 1)" };
    // The body is the layer's containing block; it is left positioned (never reset) so overlapping slides cannot lose it.
    if (getComputedStyle(body).position === "static") body.style.position = "relative";
    const layer = document.createElement("div");
    layer.setAttribute("data-tab-slide-layer", "");
    layer.setAttribute("aria-hidden", "true");
    layer.setAttribute("inert", "");
    layer.style.cssText = `position:absolute;left:0;right:0;top:${Math.round(strip.getBoundingClientRect().bottom - body.getBoundingClientRect().top)}px;pointer-events:none;`;
    // The moved panel is only a picture of the old content: its ids must not duplicate the new panel's.
    outgoing.forEach((node) => {
      if (typeof settleWalkEntrances === "function") settleWalkEntrances(node);
      if (node.hasAttribute("id")) node.removeAttribute("id");
      node.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
      layer.appendChild(node);
    });
    body.appendChild(layer);
    const done = () => layer.remove();
    const out = layer.animate([{ transform: "translateX(0)", opacity: 1 }, { transform: `translateX(${-sign * 100}%)`, opacity: 0 }], { ...timing, fill: "forwards" });
    out.onfinish = done;
    out.oncancel = done;
    incoming.forEach((node) => node.animate([{ transform: `translateX(${sign * 100}%)`, opacity: 0 }, { transform: "translateX(0)", opacity: 1 }], timing));
    // The selected-state bar slides from the old tab's position to the new one's, with the content.
    const tab = strip.querySelector(".is-on");
    if (previousBar && tab) {
      try {
        tab.animate(barSlideKeyframes(previousBar, strip.getBoundingClientRect(), tab.getBoundingClientRect(), insetOf(tab)), { ...timing, pseudoElement: "::before" });
      } catch (_) { /* pseudo-element animation unsupported: the bar simply appears */ }
    }
  });
  observer.observe(body, { childList: true });
  return observer;
}

if (typeof module !== "undefined" && module.exports) module.exports = { SECTION_TABS, TOWN_SECTION_TABS, barGeometry, barSlideKeyframes, sectionTabsMarkup, installSectionTabSlide, isSectionTabSwitch };
