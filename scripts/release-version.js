"use strict";
// The release version in every script and stylesheet URL of the app's pages.
//
// A page that names its scripts as plain "js/app.js" can be answered by a browser or service-worker
// cache that still holds an OLDER release's file, so a new page runs beside an old script (or the
// reverse): globals redeclared, styles missing. Carrying the release in each URL ("js/app.js?v=v445")
// makes that impossible: a cache that does not hold this release's copy has no entry for the URL and
// goes to the network. The version is the bot-owned marker in js/app-cache-version.js, so nothing
// here edits it; the build stamps it into the pages it ships and server.js stamps it when serving locally.
const fs = require("fs");
const path = require("path");

const MARKER_FILE = path.join("js", "app-cache-version.js");
const VERSION_PATTERN = /v\d+/;

/** The release the marker holds ("v445"), or "" when it cannot be read. */
function readReleaseVersion(root) {
  try {
    const source = fs.readFileSync(path.join(root || path.join(__dirname, ".."), MARKER_FILE), "utf8");
    const match = VERSION_PATTERN.exec(source.slice(source.indexOf("APP_CACHE_VERSION")));
    return match ? match[0] : "";
  } catch {
    return "";
  }
}

// Same-site files only: an absolute URL, a protocol-relative one or a data: URL belongs to someone else.
function isOwnAsset(url) {
  return !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url) && !/[?#]/.test(url);
}

function stampTag(tag, version) {
  const isScript = /^<script\b/i.test(tag);
  if (!isScript && !/\brel=["']?stylesheet\b/i.test(tag)) return tag;
  const attribute = isScript ? "src" : "href";
  return tag.replace(new RegExp(`(\\s${attribute}=)(["'])([^"']*)\\2`, "i"), (whole, lead, quote, url) =>
    isOwnAsset(url) ? `${lead}${quote}${url}?v=${version}${quote}` : whole);
}

/** Adds ?v=<version> to every same-site <script src> and stylesheet <link href>. Idempotent; no version leaves the page as it is. */
function stampAssetUrls(html, version) {
  if (!version) return html;
  return html.replace(/<(?:script|link)\b[^>]*>/gi, (tag) => stampTag(tag, version));
}

module.exports = { readReleaseVersion, stampAssetUrls };
