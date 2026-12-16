// The shared Places | Nearby | Walks tab strip: one markup function for every surface that shows it (the forest /places/ page,
// a town page and its Nearby and Walks tabs, the forest-wide /nearby screen and /walks). Each tab is a link (a tab is an address).
// The homepage (index.html) is a separate marketing surface and mirrors this strip by hand in assets/home/home.css; a unit test keeps
// its labels and addresses equal to this function's. The markup function is pure (no DOM, no network, no app state); installSectionTabSlide below is the one browser-side motion.

const SECTION_TABS = [
  { key: "places", label: "Places" },
  { key: "nearby", label: "Nearby" },
  { key: "walks", label: "Walks" },
];

/**
 * { current: "places" | "nearby" | "walks", hrefs: { places, nearby, walks }, label (the nav's aria-label), walks (false leaves the
 * Walks tab out), escape (escapeHtml), extra (optional attributes for the Walks link) }.
 */
function sectionTabsMarkup({ current, hrefs, label, walks = true, escape, walksAttrs = "", nearbyAttrs = "", placesAttrs = "", placesLabel = "" }) {
  const tabs = SECTION_TABS.filter((tab) => walks || tab.key !== "walks").map((tab) => {
    const on = tab.key === current;
    const attrs = tab.key === "walks" ? walksAttrs : tab.key === "nearby" ? nearbyAttrs : on ? "" : placesAttrs;
    const extra = attrs ? ` ${attrs}` : "";
    return `<a class="town-tab${on ? " is-on" : ""}" href="${escape(hrefs[tab.key])}"${extra} data-town-tab="${tab.key}"${on ? ' aria-current="page"' : ""}>${escape(tab.key === "places" && placesLabel ? placesLabel : tab.label)}</a>`;
  });
  return `<nav class="town-tabs" aria-label="${escape(label)}">${tabs.join("")}</nav>`;
}

/** The tab a rendered strip marks as current (its `data-town-tab`), or null when the root holds no strip. */
function sectionTabKeyIn(root) {
  const on = root && root.querySelector && root.querySelector(".town-tabs [aria-current]");
  return on ? on.getAttribute("data-town-tab") : null;
}

/**
 * Whether replacing the screen `before` with `after` is a switch between two tabs of the shared strip. Such a switch (within the same place: the header title is the same) moves only the
 * content below the strip (installSectionTabSlide); the screen-level slide (the whole panel, header and strip included) must not
 * also run, so every tab set gets the content-only motion from here and none opts in.
 */
function isSectionTabSwitch(before, after) {
  const from = sectionTabKeyIn(before);
  const to = sectionTabKeyIn(after);
  if (!(from && to && from !== to)) return false;
  // Only within one place: the header must name the same place (a town's Nearby back to the forest Places is a screen change).
  const titleOf = (root) => {
    // The h2 alone: the header also holds chips and buttons (the Nearby "5 min" chip, Sign out) that differ per tab.
    const title = root.querySelector && root.querySelector(".inspector-title-section h2");
    return title ? String(title.textContent || "").trim() : "";
  };
  return titleOf(before) === titleOf(after);
}

/**
 * The one tab-switch motion, for every panel that shows the strip: when the current tab changes, the strip (and the panel header
 * above it) stays put while the old content slides out and the new content slides in beside it, as if pushing it out. Watches the
 * panel body, so every view that renders the strip gets it from here and none builds its own. Nothing moves for a first render, a
 * refresh of the same tab or a change of place, and nothing moves under reduced motion. Browser only.
 */
function installSectionTabSlide(body, { reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches } = {}) {
  if (!body || typeof MutationObserver !== "function") return null;
  const order = SECTION_TABS.map((tab) => tab.key);
  const stripOf = () => Array.from(body.children).find((child) => child.classList && child.classList.contains("town-tabs")) || null;
  const keyOf = (strip) => {
    const on = strip && strip.querySelector("[aria-current]");
    return on ? on.getAttribute("data-town-tab") : null;
  };
  let seen = keyOf(stripOf());
  const observer = new MutationObserver((records) => {
    const strip = stripOf();
    const now = keyOf(strip);
    const before = seen;
    seen = now;
    if (!strip || !now || !before || before === now || reducedMotion()) return;
    const outgoing = [];
    records.forEach((record) => record.removedNodes.forEach((node) => {
      if (node.nodeType === 1 && !node.isConnected && !node.classList.contains("town-tabs")) outgoing.push(node);
    }));
    const incoming = Array.from(body.children).filter((child) => child !== strip && !child.hasAttribute("data-tab-slide-layer") && child.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_PRECEDING);
    if (!outgoing.length || !incoming.length || typeof strip.animate !== "function") return;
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
  });
  observer.observe(body, { childList: true });
  return observer;
}

if (typeof module !== "undefined" && module.exports) module.exports = { SECTION_TABS, sectionTabsMarkup, installSectionTabSlide, isSectionTabSwitch };
