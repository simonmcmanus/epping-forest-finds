#!/usr/bin/env node
"use strict";
// The single build-time switch for the developer-only fake tree (dev/fake-tree.js). Run LAST by
// `npm run build`. Fail-safe: only a Netlify deploy preview or branch deploy keeps the tool (and injects
// it into the built app pages); every other Netlify build (production, missing or unknown CONTEXT) deletes
// it, so production lacks the file. Local and CI builds (neither NETLIFY nor CONTEXT set) are left alone,
// as the Playwright runs use server.js to inject. --force deletes regardless; tests pass --root to work on
// a copy. Idempotent. Any non-preview CONTEXT (e.g. `netlify dev`, CONTEXT=dev) deletes the tracked
// dev/fake-tree.js by design; restore it with `git checkout dev/fake-tree.js`. See spec/spec-community.md "Dev fake tree".
const fs = require("fs");
const path = require("path");

const DEV_ONLY_FILES = ["dev/fake-tree.js"];
const INJECTED_PAGES = ["app.html", "nearby-index.html", "walks-index.html"];
const KEEP_CONTEXTS = ["deploy-preview", "branch-deploy"];
// The release version may follow the file name (scripts/release-version.js).
const NATIVE_SCRIPT_PATTERN = /<script src="js\/native\.js(?:\?[^"]*)?"><\/script>/;
const FLAG_MARKUP = "<script>window.__FF_DEV_TOOLS_ALLOWED__=true</script>";

// Adds the allow flag and the dev script just before js/native.js (so the fake geolocation is in place before
// the app reads it). Pages without that tag, and pages already injected, are returned unchanged.
function injectDevTools(html) {
  if (!NATIVE_SCRIPT_PATTERN.test(html) || html.includes("__FF_DEV_TOOLS_ALLOWED__")) return html;
  return html.replace(NATIVE_SCRIPT_PATTERN, (tag) =>
    `${FLAG_MARKUP}\n  <script src="/dev/fake-tree.js"></script>\n  ${tag}`);
}

// "keep" | "strip" | "skip"
function decide(argv, env) {
  env = env || {};
  if (argv.includes("--force")) return "strip";
  if (KEEP_CONTEXTS.includes(env.CONTEXT)) return "keep";
  if (env.NETLIFY === "true" || env.CONTEXT) return "strip";
  return "skip";
}

function stripDevTools(root) {
  const removed = [];
  for (const rel of DEV_ONLY_FILES) {
    const file = path.join(root, rel);
    if (fs.existsSync(file)) { fs.rmSync(file, { force: true }); removed.push(rel); }
  }
  return removed;
}

function injectBuiltPages(root) {
  const injected = [];
  for (const rel of INJECTED_PAGES) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, "utf8");
    const next = injectDevTools(html);
    if (next !== html) { fs.writeFileSync(file, next); injected.push(rel); }
  }
  return injected;
}

function main(argv, env) {
  const i = argv.indexOf("--root");
  const root = i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : path.join(__dirname, "..");
  const action = decide(argv, env);
  if (action === "skip") {
    console.log("Strip dev tools: skipped (not a Netlify build)");
  } else if (action === "keep") {
    const injected = injectBuiltPages(root);
    console.log(`Dev tools kept for ${env.CONTEXT}: ${injected.length ? `injected into ${injected.join(", ")}` : "already injected"}`);
  } else {
    const removed = stripDevTools(root);
    console.log(removed.length ? `Stripped dev tools: ${removed.join(", ")}` : "Stripped dev tools: none present");
  }
}

if (require.main === module) main(process.argv.slice(2), process.env);

module.exports = { stripDevTools, injectBuiltPages, injectDevTools, decide, DEV_ONLY_FILES };
