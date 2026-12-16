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
// heading with a small outline icon over a card of roomy tappable rows, each a title, its muted host and an arrow out.
// `items` are { url, title }; a row with no URL is plain text. `kind` picks the heading icon ("sources" book, "links" chain).
// Pure string building (no DOM) so the build can render the same block into the static town pages.
const SOURCES_ICON_PATHS = {
  sources: '<path d="M4 3.5A1.5 1.5 0 0 1 5.5 2H13v10H5.5A1.5 1.5 0 0 0 4 13.5z"/><path d="M4 13.5A1.5 1.5 0 0 0 5.5 15H13v-3"/>',
  links: '<path d="M6.5 9.5a2.5 2.5 0 0 0 3.5 0l2-2a2.5 2.5 0 0 0-3.5-3.5L7.7 4.8"/><path d="M9.5 6.5a2.5 2.5 0 0 0-3.5 0l-2 2a2.5 2.5 0 0 0 3.5 3.5l.8-.8"/>',
};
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
  const icon = `<svg class="sources-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SOURCES_ICON_PATHS[kind] || SOURCES_ICON_PATHS.sources}</svg>`;
  return `<section class="sources-block"><h${level} class="detail-section-heading sources-heading">${icon}<span>${escapeHtml(heading)}</span></h${level}><ul class="sources-list">${rows.join("")}</ul></section>`;
}

if (typeof module !== "undefined" && module.exports) module.exports = { sourcesSectionHtml };
