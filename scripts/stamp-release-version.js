#!/usr/bin/env node
"use strict";
// Run FIRST by `npm run build`: stamps the release version (js/app-cache-version.js) into the script and
// stylesheet URLs of the app's own page shells, so the pages the generators template off them inherit it.
// Idempotent. See scripts/release-version.js.
const fs = require("fs");
const path = require("path");
const { readReleaseVersion, stampAssetUrls } = require("./release-version");

const PAGES = ["app.html", "nearby-index.html"];

function stampPages(root) {
  const version = readReleaseVersion(root);
  if (!version) throw new Error("js/app-cache-version.js holds no release version");
  const stamped = [];
  for (const rel of PAGES) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, "utf8");
    const next = stampAssetUrls(html, version);
    if (next !== html) { fs.writeFileSync(file, next); stamped.push(rel); }
  }
  return stamped;
}

if (require.main === module) {
  const i = process.argv.indexOf("--root");
  const root = i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : path.join(__dirname, "..");
  console.log(`Stamped release version into: ${stampPages(root).join(", ") || "nothing (already stamped)"}`);
}

module.exports = { stampPages };
