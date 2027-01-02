"use strict";
// The generated pages' place card: the shared tile (nearestTileHtml, js/shared.js) the live Nearby list and a place's "Places close by"
// draw, so a static page already has the live shape and nothing reflows when the app boots. There is no reader position at build time, so
// the passive walking metadata and arrow appear only where the card is given a distance and a point (the bearing is from `origin`, the Forest centre).
const { nearestTileHtml, treeTagPlateHtml } = require("../../js/shared.js");
const { escapeHtml } = require("./html-template.js");

function walkTimeLabel(metres) {
  const minutes = metres / (5000 / 60);
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins > 0 ? `${hours}h ${mins}min` : `${hours}h`;
}

// metres is optional: omitted, the card has no walking metadata rather than a 0 or a blank. A card with no href is a plain card, not a link to nowhere.
// `rules` is the app's own rule set (loadAppRules): formatDistance, bearingDegrees, appIconHtml.
function staticNearestTileHtml(rules, href, iconHtml, name, metres, { typeLabel = "", tag = null, treeKey = "", latitude = null, longitude = null, origin = rules.DEFAULT_LOCATION, classes = "" } = {}) {
  const walkingIcon = rules.appIconHtml("walking-large", "app-icon walk-icon");
  const hasPosition = Number.isFinite(latitude) && Number.isFinite(longitude);
  const bearing = hasPosition
    ? Math.round(rules.bearingDegrees(origin.latitude, origin.longitude, latitude, longitude) * 10) / 10
    : null;
  return nearestTileHtml({
    tag: href ? "a" : "div",
    href,
    classes: href ? classes : `${classes} nearest-item--static`,
    iconHtml: iconHtml || "",
    name,
    metaParts: [
      Number.isFinite(metres) ? `<span class="nearest-walk"><span class="nearest-walk-values">${rules.formatDistance(metres)} · ${walkTimeLabel(metres)}</span>${walkingIcon ? ` ${walkingIcon}` : ""}</span>` : "",
      escapeHtml(typeLabel),
      tag ? treeTagPlateHtml(tag, { variant: "compact", treeKey, escape: escapeHtml }) : "",
    ],
    arrow: hasPosition ? { lat: latitude, lon: longitude, angle: bearing } : null,
    escape: escapeHtml,
  });
}

module.exports = { staticNearestTileHtml, walkTimeLabel };
