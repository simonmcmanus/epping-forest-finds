// The shared Places | Nearby | Walks tab strip: one markup function for every surface that shows it (the forest /places/ page,
// a town page and its Nearby and Walks tabs, the forest-wide /nearby screen and /walks). Each tab is a link (a tab is an address).
// The homepage (index.html) is a separate marketing surface and mirrors this strip by hand in assets/home/home.css; a unit test keeps
// its labels and addresses equal to this function's. Pure: no DOM, no network, no app state.

const SECTION_TABS = [
  { key: "places", label: "Places" },
  { key: "nearby", label: "Nearby" },
  { key: "walks", label: "Walks" },
];

/**
 * { current: "places" | "nearby" | "walks", hrefs: { places, nearby, walks }, label (the nav's aria-label), walks (false leaves the
 * Walks tab out), escape (escapeHtml), extra (optional attributes for the Walks link) }.
 */
function sectionTabsMarkup({ current, hrefs, label, walks = true, escape, walksAttrs = "", nearbyAttrs = "", placesAttrs = "" }) {
  const tabs = SECTION_TABS.filter((tab) => walks || tab.key !== "walks").map((tab) => {
    const on = tab.key === current;
    const attrs = tab.key === "walks" ? walksAttrs : tab.key === "nearby" ? nearbyAttrs : on ? "" : placesAttrs;
    const extra = attrs ? ` ${attrs}` : "";
    return `<a class="town-tab${on ? " is-on" : ""}" href="${escape(hrefs[tab.key])}"${extra} data-town-tab="${tab.key}"${on ? ' aria-current="page"' : ""}>${escape(tab.label)}</a>`;
  });
  return `<nav class="town-tabs" aria-label="${escape(label)}">${tabs.join("")}</nav>`;
}

if (typeof module !== "undefined" && module.exports) module.exports = { SECTION_TABS, sectionTabsMarkup };
