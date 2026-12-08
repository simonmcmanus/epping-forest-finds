const path = require("path");
const { generate } = require("../../scripts/generate-find-pages.js");

// /nearby/pubs/ etc. are gitignored build output (`npm run build`). Generating them once here, before
// any worker starts, means specs can rely on them and workers never race rewriting (truncating) pages
// another worker is loading. Unconditional so the pages always match the current build.
module.exports = async function globalSetup() {
  generate(path.join(__dirname, "..", ".."));
};
