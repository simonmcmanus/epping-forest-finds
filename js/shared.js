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
