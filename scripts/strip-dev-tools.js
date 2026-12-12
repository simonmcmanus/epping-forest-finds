#!/usr/bin/env node
"use strict";
// Deletes the developer-only tools from a deploy build so they can never be served in production.
// Run by `npm run build` (Netlify runs it on every deploy); never run it in local flows. Idempotent.
// Tests pass --root to work on a copy. See spec/spec-community.md "Dev fake tree".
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

function main(argv) {
  const i = argv.indexOf("--root");
  const root = i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : path.join(__dirname, "..");
  const removed = stripDevTools(root);
  console.log(removed.length ? `Stripped dev tools: ${removed.join(", ")}` : "Stripped dev tools: none present");
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { stripDevTools, DEV_ONLY_FILES };
