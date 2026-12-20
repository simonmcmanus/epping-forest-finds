"use strict";
// The one URL-slug scheme for a filter category: the key with underscores turned into hyphens. The
// /nearby/<slug>/ pages (scripts/generate-find-pages.js) and the /places/<town>/<slug>/ pages
// (scripts/lib/town-categories.js) both use it, so the same category has the same slug on both.

function slugFor(key) {
  return key.replace(/_/g, "-");
}

module.exports = { slugFor };
