/*
 * Three variants of the place detail page, switchable via ?variant=a|b|c.
 * This is a throwaway UI prototype for deciding how a restaurant / shop / pub
 * detail should feel before the production inspector is changed.
 */

const PLACE = {
  name: "Miller & Carter",
  type: "Restaurant",
  category: "Food & drink",
  icon: "/data/icons/restaurant.png",
  address: "High Road, Epping CM16 5HW",
  hours: "Mo–Su 12:00–23:00",
  website: "millerandcarter.co.uk",
  phone: "+44 199 281 4807",
  walk: "4 min walk",
  forest: "120m from Epping Forest",
  status: "Open now",
  summary: "A dependable stop for a proper meal after a walk through the forest.",
  verified: "Checked 17 Dec 2026",
};

const VARIANTS = [
  { key: "a", name: "Story-led", note: "Make the place feel like a destination." },
  { key: "b", name: "At-a-glance", note: "Make the useful facts scannable first." },
  { key: "c", name: "Field guide", note: "Make it feel like a local recommendation." },
];

const uiIcon = (name, label = "") => {
  if (name === "walking") return '<img class="ui-icon ui-icon-img" src="/data/icons/walking.png" alt="">';
  const paths = {
    back: '<path d="m15 5-7 7 7 7"/><path d="M8 12h11"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.8 9h16.4M3.8 15h16.4M12 3.5c2.2 2.3 3.3 5.1 3.3 8.5s-1.1 6.2-3.3 8.5c-2.2-2.3-3.3-5.1-3.3-8.5S9.8 5.8 12 3.5Z"/>',
    phone: '<path d="M7.2 4.2 9.5 3l2 4.2-2 1.3c1 2.1 2.6 3.7 4.7 4.7l1.3-2 4.2 2-1.2 2.3c-.5 1-1.6 1.5-2.7 1.2C10.8 15.5 8.5 13.2 7.3 8.2c-.3-1.1.2-2.2 1.2-2.7Z"/>',
    check: '<path d="m5 12 4.2 4.2L19 6.5"/>',
    share: '<path d="M12 16V3M8 7l4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    arrow: '<path d="M5 12h13M13 6l6 6-6 6"/>',
    sparkle: '<path d="m12 3 1.2 5.8L19 10l-5.8 1.2L12 17l-1.2-5.8L5 10l5.8-1.2L12 3ZM19 16l.5 2.5L22 19l-2.5.5L19 22l-.5-2.5L16 19l2.5-.5L19 16Z"/>',
    plate: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5.5"/><path d="M4 5v6M2.5 5v6M5.5 5v6M4 11v8M20 5v14"/>',
  };
  const hidden = label ? "" : ' aria-hidden="true"';
  return `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"${hidden} focusable="false"${label ? ` aria-label="${label}"` : ""}>${paths[name] || paths.sparkle}</svg>`;
};

const categoryIcon = (className = "") => `<span class="category-icon ${className}"><img src="${PLACE.icon}" alt=""></span>`;

const actionRow = (kind = "full") => `<div class="action-row">
  <span class="walk-pill">${uiIcon("walking")} ${PLACE.walk}</span>
  ${kind === "full" ? `<button class="action action--primary" type="button">${uiIcon("check")} Check</button>` : ""}
  <button class="action" type="button" aria-label="Open in Maps">${uiIcon("pin")}</button>
  <button class="action" type="button" aria-label="Share place">${uiIcon("share")}</button>
</div>`;

const detailLink = (icon, label, value, href = "#") => `<a class="detail-link" href="${href}">
  <span class="detail-link-icon">${uiIcon(icon)}</span><span><small>${label}</small><strong>${value}</strong></span>${uiIcon("arrow")}
</a>`;

const dataNeeds = (present, future) => `<aside class="data-needs" aria-label="Prototype data notes">
  <div class="data-needs-heading"><span>${uiIcon("sparkle")}</span><div><strong>Data this direction would want</strong><small>What is already available, and what could make it richer</small></div></div>
  <div class="data-tags"><span class="data-tag data-tag--present">✓ ${present}</span>${future.map((item) => `<span class="data-tag">+ ${item}</span>`).join("")}</div>
</aside>`;

const nearby = `<section class="nearby-strip">
  <div class="section-label"><span>Keep exploring</span><a href="#">See all nearby ${uiIcon("arrow")}</a></div>
  <div class="nearby-items">
    <a href="#" class="nearby-item"><img src="/data/icons/tree.png" alt=""><span><strong>Veteran trees</strong><small>3 within 10 min</small></span></a>
    <a href="#" class="nearby-item"><img src="/data/icons/walking.png" alt=""><span><strong>Forest paths</strong><small>From 2 min away</small></span></a>
    <a href="#" class="nearby-item"><img src="/data/icons/beer.png" alt=""><span><strong>More food & drink</strong><small>8 close by</small></span></a>
  </div>
</section>`;

function shell(content, className) {
  return `<section class="detail-demo ${className}">${content}</section>`;
}

function header({ eyebrow = PLACE.category, intro = "" } = {}) {
  return `<header class="place-header">
    <div class="header-top"><button class="back-button" type="button" aria-label="Back">${uiIcon("back")}</button><span class="header-eyebrow">${eyebrow}</span><span class="header-spacer"></span></div>
    <div class="header-identity">${categoryIcon()}<div><h1>${PLACE.name}</h1><p>${PLACE.type}</p>${intro ? `<span class="header-intro">${intro}</span>` : ""}</div></div>
  </header>`;
}

function variantA() {
  return shell(`${header({ eyebrow: "A place to pause", intro: "A good stop after the trees" })}
    <div class="story-body">
      ${actionRow()}
      <div class="story-callout"><span class="callout-mark">${uiIcon("plate")}</span><div><strong>${PLACE.summary}</strong><span>${PLACE.forest} · ${PLACE.status}</span></div></div>
      <section class="story-facts" aria-label="Useful details">
        <div class="section-label"><span>Useful details</span><span class="verified">${uiIcon("check")} ${PLACE.verified}</span></div>
        <div class="story-fact-grid">
          ${detailLink("pin", "Find it", PLACE.address)}
          ${detailLink("clock", "Hours", PLACE.hours)}
          ${detailLink("globe", "Website", PLACE.website)}
          ${detailLink("phone", "Call", PLACE.phone, "tel:+441992814807")}
        </div>
      </section>
      <div class="soft-prompt"><span>${uiIcon("sparkle")}</span><span><strong>Make it yours</strong><small>Save a favourite or tell the community what you found here.</small></span><button type="button">Save</button></div>
      ${nearby}
      ${dataNeeds("address · hours · website · phone", ["price band", "cuisine", "booking link", "accessibility", "local story"])}
    </div>`, "concept-story");
}

function variantB() {
  return shell(`${header({ eyebrow: "Restaurant · Food & drink" })}
    <div class="glance-body">
      ${actionRow()}
      <div class="glance-highlights"><div><span class="highlight-icon highlight-icon--open">${uiIcon("check")}</span><strong>${PLACE.status}</strong><small>Today until 23:00</small></div><div><span class="highlight-icon">${uiIcon("walking")}</span><strong>${PLACE.walk}</strong><small>From your location</small></div><div><span class="highlight-icon">${uiIcon("pin")}</span><strong>120m</strong><small>From forest edge</small></div></div>
      <section class="fact-stack" aria-label="Place details">
        <div class="section-label"><span>At a glance</span><span class="source-chip">OpenStreetMap + community</span></div>
        ${detailLink("pin", "Address", PLACE.address)}
        ${detailLink("clock", "Opening hours", PLACE.hours)}
        ${detailLink("globe", "Website", PLACE.website)}
        ${detailLink("phone", "Phone", PLACE.phone, "tel:+441992814807")}
      </section>
      <section class="quick-profile"><div class="section-label"><span>Could be useful</span></div><div class="profile-chips"><span>🍽️ Full meals</span><span>💷 Price to add</span><span>♿ Access to add</span><span>🐕 Dogs to add</span></div></section>
      ${nearby}
      ${dataNeeds("scannable contact facts · walk time", ["open now calculation", "price band", "dietary options", "wheelchair access", "parking / toilets"])}
    </div>`, "concept-glance");
}

function variantC() {
  return shell(`${header({ eyebrow: "Local field guide", intro: "A useful stop on your forest day" })}
    <div class="guide-body">
      <div class="guide-ribbon"><span>${uiIcon("sparkle")} LOCAL FIND</span><span>${PLACE.verified}</span></div>
      <div class="guide-hero"><div class="guide-hero-icon">${categoryIcon()}</div><div><strong>Worth knowing</strong><p>${PLACE.summary}</p></div></div>
      ${actionRow("compact")}
      <section class="guide-section"><div class="section-label"><span>Plan your stop</span></div><div class="plan-grid"><div><span>${uiIcon("clock")}</span><strong>${PLACE.hours}</strong><small>Opening hours</small></div><div><span>${uiIcon("walking")}</span><strong>${PLACE.walk}</strong><small>From you</small></div><div><span>${uiIcon("pin")}</span><strong>${PLACE.forest}</strong><small>Forest context</small></div></div></section>
      <section class="guide-section"><div class="section-label"><span>Get there & get in touch</span></div><div class="guide-links">${detailLink("pin", "Address", PLACE.address)}${detailLink("globe", "Website", PLACE.website)}${detailLink("phone", "Phone", PLACE.phone, "tel:+441992814807")}</div></section>
      <div class="guide-question"><span>?</span><div><strong>Help build the picture</strong><small>Is this still right? Add a check, correction or a useful local note.</small></div><button type="button">Check place</button></div>
      ${nearby}
      ${dataNeeds("local story · verification · community check", ["photos", "cuisine / price", "amenities", "booking", "step-free access"])}
    </div>`, "concept-guide");
}

const renderers = { a: variantA, b: variantB, c: variantC };
let current = "a";

function setVariant(next, updateUrl = true) {
  current = VARIANTS.some((variant) => variant.key === next) ? next : "a";
  if (updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set("variant", current);
    window.history.replaceState({}, "", url);
  }
  const variant = VARIANTS.find((item) => item.key === current);
  document.getElementById("prototypeRoot").innerHTML = renderers[current]();
  document.getElementById("variantLabel").innerHTML = `<strong>${variant.key.toUpperCase()}</strong><span>${variant.name}</span><small>${variant.note}</small>`;
  document.body.dataset.variant = current;
  document.title = `${variant.name} place details prototype | Epping Forest Finds`;
}

document.querySelectorAll(".prototype-switcher button").forEach((button) => {
  button.addEventListener("click", () => {
    const index = VARIANTS.findIndex((variant) => variant.key === current);
    const next = VARIANTS[(index + Number(button.dataset.step) + VARIANTS.length) % VARIANTS.length].key;
    setVariant(next);
  });
});

document.addEventListener("keydown", (event) => {
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  const index = VARIANTS.findIndex((variant) => variant.key === current);
  const step = event.key === "ArrowRight" ? 1 : -1;
  setVariant(VARIANTS[(index + step + VARIANTS.length) % VARIANTS.length].key);
});

const requested = new URLSearchParams(window.location.search).get("variant");
setVariant(requested || "a", false);
