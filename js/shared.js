// Helpers that more than one page needs: the app (app.html, loaded before every other app script) and the
// admin dashboard (admin.html). Plain functions only, no state and no DOM access at load time.

function escapeHtml(value) {
  // A missing value is empty text, not the word "undefined" or "null" on the screen.
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// One style for every link that leaves the app (a place's website, its sources, community pages):
// the label, a small decorative arrow, and screen-reader text saying it opens in a new tab.
// className adds extra classes; ariaLabel replaces the spoken name when the label alone is unclear.
const EXTERNAL_LINK_ICON_SVG = '<svg class="ext-link-icon" viewBox="0 0 16 16" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 3H3.5A1.5 1.5 0 0 0 2 4.5v8A1.5 1.5 0 0 0 3.5 14h8a1.5 1.5 0 0 0 1.5-1.5V10"/><path d="M9 2h5v5M14 2 7.5 8.5"/></svg>';

function externalLinkHtml(url, label, { className = "", ariaLabel = "" } = {}) {
  const classes = className ? `ext-link ${className}` : "ext-link";
  const aria = ariaLabel ? ` aria-label="${escapeHtml(ariaLabel)}"` : "";
  const hint = ariaLabel ? "" : '<span class="sr-only"> (opens in a new tab)</span>';
  return `<a class="${escapeHtml(classes)}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"${aria}><span class="ext-link-label">${escapeHtml(label)}</span>${EXTERNAL_LINK_ICON_SVG}${hint}</a>`;
}

// What a link reads as: the page's title when we have one, else the tidy hostname ("example.org").
function linkLabel(url, title) {
  if (typeof title === "string" && title.trim()) return title.trim();
  try { return new URL(url).hostname.replace(/^www\./, "") || url; } catch (_) { return url; }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function forEachGeojsonCoordinate(collection, visit) {
  for (const feature of collection.features || []) {
    walkCoordinates(feature.geometry && feature.geometry.coordinates, visit);
  }
}

function walkCoordinates(value, visit) {
  if (!Array.isArray(value)) return;
  if (typeof value[0] === "number" && typeof value[1] === "number") {
    visit(value);
    return;
  }
  for (const item of value) walkCoordinates(item, visit);
}

function lineSegmentsFromGeometry(geometry) {
  if (!geometry) return [];
  if (geometry.type === "LineString") return [geometry.coordinates || []];
  if (geometry.type === "MultiLineString") return geometry.coordinates || [];
  return [];
}

function polygonRingsFromGeometry(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon") return [geometry.coordinates || []];
  if (geometry.type === "MultiPolygon") return geometry.coordinates || [];
  return [];
}

/**
 * One of the shared motion tokens in css/base.css (--motion-fast, --motion-base, --motion-slow in ms; --ease-out, --ease-in-out as curves),
 * read for animations started from script so they match the CSS ones. `fallback` is used when the page does not define the token.
 */
function motionToken(name, fallback) {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!raw) return fallback;
  return /ms$/.test(raw) ? parseFloat(raw) : raw;
}

// The one Sources block (a place's sources and external links, a named tree's sources, a town's About sources): a section
// heading over a card of roomy tappable rows, each a title, its muted host and an arrow out.
// `items` are { url, title }; a row with no URL is plain text. `kind` is accepted for callers that distinguish sources
// from external links, but the heading is intentionally text-only so it does not reserve an image slot.
// Pure string building (no DOM) so the build can render the same block into the static town pages.
const SOURCES_ARROW_SVG = '<svg class="sources-row-arrow" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 3H3.5A1.5 1.5 0 0 0 2 4.5v8A1.5 1.5 0 0 0 3.5 14h8a1.5 1.5 0 0 0 1.5-1.5V10"/><path d="M9 2h5v5M14 2 7.5 8.5"/></svg>';

function sourcesSectionHtml(items, { heading = "Sources", kind = "sources", level = 3 } = {}) {
  const rows = (Array.isArray(items) ? items : []).map((item) => {
    const entry = typeof item === "string" ? { url: item } : item || {};
    const url = /^https?:\/\//i.test(String(entry.url || "")) ? String(entry.url) : "";
    let host = "";
    if (url) { try { host = new URL(url).hostname.replace(/^www\./, ""); } catch (_) { host = ""; } }
    const title = String(entry.title || entry.label || "").trim() || host || "Source";
    const sub = host && host !== title ? `<span class="sources-row-host">${escapeHtml(host)}</span>` : "";
    const text = `<span class="sources-row-text"><span class="sources-row-title">${escapeHtml(title)}</span>${sub}</span>`;
    if (!url) return `<li><span class="sources-row is-static">${text}</span></li>`;
    return `<li><a class="sources-row" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${text}${SOURCES_ARROW_SVG}<span class="sr-only"> (opens in a new tab)</span></a></li>`;
  });
  if (!rows.length) return "";
  return `<section class="sources-block"><h${level} class="detail-section-heading sources-heading">${escapeHtml(heading)}</h${level}><ul class="sources-list">${rows.join("")}</ul></section>`;
}

// The one place tile: every reference to a place or thing (the Nearby list, Search results, a place's "Places close by", a town row,
// the generated pages' cards) is drawn by this builder, so the markup, the CSS (.nearest-item, css/map-ui.css) and the
// handlers that key on it (the direction arrows, the list diff and animation, the arrow-key walk) see one shape.
// Pure string building, so the build can render the same tile into the static pages (see the design system's Nearby tile).
//   tag        "button" (default, opens in place), "a" (needs href) or "div" (a plain, non-interactive card)
//   attrs      trusted extra attributes ("data-overview-type=... data-overview-key=..."); classes adds to .nearest-item
//   iconHtml   trusted icon markup (omit it for no icon slot at all); name is plain text, escaped here
//   nameExtraHtml  trusted markup after the name (the community clue slot)
//   metaParts  already-escaped html pieces (passive walking metadata, category, tag...) joined with " · " in the footer
//   arrow      { lat, lon, angle?, hidden? } for the direction arrow, or null; angle is a static page's bearing
//   tailHtml   trusted markup after the footer (the cue); chevron adds the town row's trailing "›"
function nearestTileHtml({ tag = "button", href = "", attrs = "", classes = "", iconHtml, name = "", nameExtraHtml = "", metaParts = [], arrow = null, tailHtml = "", chevron = false, escape = escapeHtml } = {}) {
  const cls = ["nearest-item", ...String(classes).split(/\s+/)].filter(Boolean).join(" ");
  const extra = attrs ? ` ${String(attrs).trim()}` : "";
  const head = tag === "a" ? `<a class="${cls}" href="${escape(href)}"${extra}>`
    : tag === "div" ? `<div class="${cls}"${extra}>`
      : `<button class="${cls}" type="button"${extra}>`;
  const icon = iconHtml == null ? "" : `\n      <span class="nearest-icon" aria-hidden="true">${iconHtml}</span>`;
  const parts = (metaParts || []).filter(Boolean);
  const arrowHtml = arrow
    ? `\n          <span class="nearest-arrow" data-item-lat="${escape(arrow.lat ?? "")}" data-item-lon="${escape(arrow.lon ?? "")}"${arrow.angle != null ? ` data-current-angle="${arrow.angle}" style="transform: rotate(${arrow.angle}deg)"` : ""} aria-hidden="true"${arrow.hidden ? " hidden" : ""}>\u2191</span>`
    : "";
  const footer = parts.length || arrow
    ? `\n        <div class="nearest-footer">\n          <span class="nearest-meta">${parts.join(" \u00b7 ")}</span>${arrowHtml}\n        </div>`
    : "";
  return `${head}${icon}\n      <div class="nearest-content">\n        <div class="nearest-header">\n          <span class="nearest-name">${escape(name)}</span>${nameExtraHtml}\n        </div>${footer}${tailHtml}\n      </div>${chevron ? '<span class="town-row-chevron" aria-hidden="true">\u203a</span>' : "\n    "}</${tag === "a" ? "a" : tag === "div" ? "div" : "button"}>`;
}

// A physical aluminium tree tag, shared by Find, tree facts and the metadata of live and static rows.
// Keep the real register value as text (including leading zeroes); only actual numeric tags get the
// metal plate. The Find example is decorative; every plate shows only its number.
function treeTagPlateHtml(tag, { variant = "detail", treeKey = "", escape = escapeHtml } = {}) {
  const value = String(tag ?? "");
  const compact = variant === "compact";
  if (!/^[0-9]{1,12}$/.test(value) || Number(value) === 0) {
    return (compact ? "#" : "") + escape(value);
  }
  const example = variant === "example";
  const mode = example ? "example" : compact ? "compact" : "detail";
  // A physical register identity, not the printed tag, seeds the finish. The same FNV-1a
  // hash runs in generated pages and the browser, so no flicker or accidental changes.
  let hash = 2166136261;
  for (const char of String(treeKey || (example ? "example" : "unknown"))) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const finish = (hash >>> 0) % 3 + 1;
  return `<span class="physical-tree-tag physical-tree-tag--${mode}" data-tag-finish="${finish}"${value.length > 6 ? ' data-long-tag="true"' : ""}${example ? ' aria-hidden="true"' : ""}>${compact ? '<span class="sr-only">Tag </span>' : ""}<span class="physical-tree-tag-number">${escape(value)}</span></span>`;
}

const DETAIL_FIELD_ICON_NAMES = {
  Address: "address-v1",
  Location: "address-v1",
  Website: "website-v1",
  Phone: "phone-professional",
  "Opening hours": "hours-v1",
  "Position last checked": "hours-v1",
  "Collar serial number": "record-v1",
  "Record number": "record-v1",
  "Match status": "register-match-v1",
  "Register match": "register-match-v1",
  Source: "source-v1",
  Type: "type-v1",
  "Road type": "type-v1",
  Access: "access-v1",
  Foot: "access-v1",
  Surface: "surface-v1",
  Railway: "railway-v1",
  Distance: "distance-v1",
  "Approx length": "distance-v1",
  Note: "record-v1",
};

function detailFieldIconHtml(label) {
  const name = DETAIL_FIELD_ICON_NAMES[label];
  return name
    ? `<img class="detail-field-icon" src="data/icons/detail/${name}.png" width="28" height="28" alt="" aria-hidden="true">`
    : "";
}

// A place's description paragraph, the same markup live (showLandmarkDetails) and static (/find/<slug>/) pages draw.
function detailNoteHtml(text, escape = escapeHtml) {
  return `<p class="details-description details-description--note">${detailFieldIconHtml("Note")}<span class="details-description-copy">${escape(text)}</span></p>`;
}

// How far a press may wander before it stops being a tap and becomes a drag, in CSS px from where it landed. A mouse lands
// where it is pointed (summed axis distance, as it always was); a finger drifts several pixels on the glass (iOS and
// Android treat roughly 8-10 as still a tap), so touch and pen use straight-line distance.
const MOUSE_TAP_SLOP_PX = 4;
const TOUCH_TAP_SLOP_PX = 10;
function pressIsTap(pointerType, dx, dy) {
  if (pointerType === "mouse") return Math.abs(dx) + Math.abs(dy) <= MOUSE_TAP_SLOP_PX;
  return Math.hypot(dx, dy) <= TOUCH_TAP_SLOP_PX;
}

// The page-title rule, shared by the generators (scripts/lib/html-template.js) and the running app, so the title a search
// engine reads after JavaScript runs is the one the page was served with. Search results cut titles at about 60 characters.
const TITLE_MAX = 60;
const TITLE_SUFFIX = " | Epping Forest Finds";

/** The title for the first lead (most informative first) that fits, with the brand when there is room. A name too long
 * for any of them is kept whole: the last lead. */
function pageTitle(...leads) {
  for (const lead of leads) {
    if (`${lead}${TITLE_SUFFIX}`.length <= TITLE_MAX) return `${lead}${TITLE_SUFFIX}`;
    if (lead.length <= TITLE_MAX) return lead;
  }
  return leads[leads.length - 1];
}

// Singular, natural-language label per subfilter -- "X is a pub", not "X is a pubs".
const PLACE_SINGULAR_LABELS = {
  pubs: "pub",
  restaurants: "restaurant",
  cafes: "café",
  shops: "shop",
  churches: "church",
  education: "educational institution",
  medicine: "medical site",
  campsites: "campsite",
  courts: "court",
  gyms: "gym",
  leisure: "leisure attraction",
  plaques: "plaque",
};

if (typeof module !== "undefined" && module.exports) module.exports = { pageTitle, TITLE_MAX, PLACE_SINGULAR_LABELS, pressIsTap, MOUSE_TAP_SLOP_PX, TOUCH_TAP_SLOP_PX, sourcesSectionHtml, nearestTileHtml, treeTagPlateHtml, detailFieldIconHtml, detailNoteHtml, DETAIL_FIELD_ICON_NAMES };
