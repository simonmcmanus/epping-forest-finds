#!/usr/bin/env node
"use strict";
// Deletes the developer-only tools from a deploy build so they can never be served in production.
// Run by `npm run build`, but it only strips on a real Netlify deploy (NETLIFY=true), so local and CI
// builds (which the e2e and visual jobs use) keep dev/fake-tree.js. --force strips regardless; tests
// pass --force with --root to work on a copy. Idempotent. See spec/spec-community.md "Dev fake tree".
const fs = require("fs");
const path = require("path");

const DEV_ONLY_FILES = ["dev/fake-tree.js"];

function stripDevTools(root) {
  const removed = [];
  for (const rel of DEV_ONLY_FILES) {
    const file = path.join(root, rel);
    if (fs.existsSync(file)) { fs.rmSync(file, { force: true }); removed.push(rel); }
  }
  return removed;
}

function shouldStrip(argv, env) {
  return argv.includes("--force") || (env || {}).NETLIFY === "true";
}

function main(argv, env) {
  const i = argv.indexOf("--root");
  const root = i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : path.join(__dirname, "..");
  if (!shouldStrip(argv, env)) {
    console.log("Strip dev tools: skipped (not a Netlify deploy)");
    return;
  }
  const removed = stripDevTools(root);
  console.log(removed.length ? `Stripped dev tools: ${removed.join(", ")}` : "Stripped dev tools: none present");
}

if (require.main === module) main(process.argv.slice(2), process.env);

module.exports = { stripDevTools, shouldStrip, DEV_ONLY_FILES };
