// Finding things in the design-system guide: the grouped contents (a sidebar on a wide screen, a menu on a phone), the
// search over component names, class names and source files, and the "you are here" marker.
(function () {
  "use strict";
  const toc = document.getElementById("ds-toc");
  const menu = document.getElementById("ds-menu");
  const input = document.getElementById("ds-search");
  const status = document.getElementById("ds-search-status");
  const links = [...toc.querySelectorAll("a[href^='#']")];
  const sectionOf = (link) => document.getElementById(link.getAttribute("href").slice(1));
  const narrow = window.matchMedia("(max-width: 899px)");

  function setMenu(open, { focusButton = false } = {}) {
    toc.classList.toggle("is-open", open);
    menu.setAttribute("aria-expanded", String(open));
    document.documentElement.classList.toggle("ds-menu-open", open && narrow.matches);
    if (open) input.focus();
    else if (focusButton) menu.focus();
  }
  menu.addEventListener("click", () => setMenu(menu.getAttribute("aria-expanded") !== "true"));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && toc.classList.contains("is-open")) setMenu(false, { focusButton: true });
    // Tabbing stays between the Contents button and the open menu: the page behind it is covered.
    if (event.key !== "Tab" || !toc.classList.contains("is-open") || !narrow.matches) return;
    const stops = [menu, ...toc.querySelectorAll("input, a")].filter((el) => el.offsetParent !== null);
    const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
    if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? stops[stops.length - 1] : stops[0]).focus(); }
  });
  narrow.addEventListener("change", () => setMenu(false));
  links.forEach((link) => link.addEventListener("click", () => setMenu(false)));

  // What each section can be found by: its link text and, once drawn, its headings, class names and sources.
  let index = [];
  function build() {
    index = links.map((link) => {
      const section = sectionOf(link);
      const terms = section ? [...section.querySelectorAll("h3, .ds-cap code, .ds-lead code")].map((el) => el.textContent.trim()) : [];
      const note = document.createElement("small");
      note.className = "ds-match";
      link.appendChild(note);
      return { link, note, name: link.firstChild.textContent.trim().toLowerCase(), terms: [...new Set(terms)] };
    });
    filter();
  }

  function filter() {
    const query = input.value.trim().toLowerCase();
    let count = 0;
    for (const entry of index) {
      const byName = entry.name.includes(query);
      const term = query && !byName ? entry.terms.find((t) => t.toLowerCase().includes(query)) : "";
      const show = !query || byName || Boolean(term);
      entry.link.parentElement.hidden = !show;
      entry.note.textContent = term || "";
      if (show) count += 1;
    }
    toc.querySelectorAll(".ds-toc-grp").forEach((group) => { group.hidden = !group.querySelector("li:not([hidden])"); });
    status.textContent = !query ? "" : count ? `${count} ${count === 1 ? "match" : "matches"}` : "Nothing matches. Try part of a name or a class.";
  }
  input.addEventListener("input", filter);
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const first = links.find((link) => !link.parentElement.hidden);
    if (first && input.value.trim()) first.click();
  });

  // ---- Where the reader is ------------------------------------------------------------------------------------------

  const label = document.getElementById("ds-menu-current");
  let shown = null;
  function mark() {
    const top = document.querySelector(".ds-top").offsetHeight + 24;
    let found = null;
    for (const link of links) {
      const section = sectionOf(link);
      if (section && section.getBoundingClientRect().top <= top) found = link;
    }
    if (found === shown) return;
    shown = found;
    links.forEach((link) => link.removeAttribute("aria-current"));
    label.textContent = found ? found.firstChild.textContent.trim() : "All sections";
    if (!found) return;
    found.setAttribute("aria-current", "location");
    // Keep the marked entry in view in the sidebar, without ever scrolling the page itself.
    const box = toc.getBoundingClientRect();
    const row = found.getBoundingClientRect();
    if (row.top < box.top || row.bottom > box.bottom) toc.scrollTop += row.top - box.top - box.height / 2;
  }
  let pending = 0;
  window.addEventListener("scroll", () => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; mark(); }); }, { passive: true });

  window.DsContents = { build, mark };
})();
