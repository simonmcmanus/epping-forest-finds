const path = require("path");
const { generate: generateFindPages, generateTownCategoryPages, removeStaleTownWalksPages, generateTownHubPages, generateTownNearbyPages, generateTownsIndexPage } = require("../../scripts/generate-find-pages.js");
const { generate: generateWalksPage } = require("../../scripts/generate-walks-page.js");
const { generate: generateBusinessPages } = require("../../scripts/generate-business-pages.js");
const { generate: generateReportsIndex } = require("../../scripts/generate-reports-index.js");

// /nearby/pubs/, /find/<slug>/, /places/<slug>/, /places/, /places/<slug>/<category>/, /places/<slug>/nearby/ and /reports/ are gitignored build output (`npm run build`). This is the
// ONLY place e2e writes them: once, before any worker starts, so no worker ever reads a page while
// another rewrites (truncates) it. Specs must never call these generators themselves. Unconditional so
// the pages always match the current build.
module.exports = async function globalSetup() {
  const root = path.join(__dirname, "..", "..");
  generateFindPages(root);
  generateBusinessPages(root);
  generateTownCategoryPages(root);
  removeStaleTownWalksPages(root);
  generateTownNearbyPages(root);
  generateTownHubPages(root);
  generateTownsIndexPage(root);
  generateWalksPage(root);
  generateReportsIndex(path.join(root, "reports"));
};
