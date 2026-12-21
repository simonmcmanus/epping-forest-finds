"use strict";
// Every blue plaque page (/plaques/<slug>/) has to be reachable from a crawlable hub page: the plaques hub
// (/nearby/plaques/) or a town's history page, not only from the sitemap or from /find/ and other plaque pages (#1268).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { generateTownHubPages, generateTownCategoryPages, renderPage } = require("../scripts/generate-find-pages.js");
const { loadPlaqueIndex } = require("../scripts/generate-business-pages.js");

const ROOT = path.join(__dirname, "..");
const APP_HTML = fs.readFileSync(path.join(ROOT, "app.html"), "utf8");

// One throwaway site holding the generated town pages (data symlinked, the real app.html), plus the plaques hub page.
const SITE = fs.mkdtempSync(path.join(os.tmpdir(), "plaque-hub-links-"));
fs.symlinkSync(path.join(ROOT, "data"), path.join(SITE, "data"));
fs.copyFileSync(path.join(ROOT, "app.html"), path.join(SITE, "app.html"));
fs.writeFileSync(path.join(SITE, "index.html"), "<html></html>");
fs.mkdirSync(path.join(SITE, "reports"));
generateTownHubPages(SITE);
generateTownCategoryPages(SITE);
test.after(() => fs.rmSync(SITE, { recursive: true, force: true }));

const PLAQUES = loadPlaqueIndex();
const PLAQUE_HREF = /href="\/plaques\/([^"/]+)\/"/g;
const slugsLinkedFrom = (html) => new Set([...html.matchAll(PLAQUE_HREF)].map((m) => m[1]));

function hubPages() {
  const pages = { "/nearby/plaques/": renderPage({ key: "plaques", slug: "plaques", label: "Plaques", title: "plaques", count: PLAQUES.length, groupLabel: "History", groupSlug: "history", siblings: [] }, APP_HTML) };
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name === "index.html") pages["/" + path.relative(SITE, file).replace(/index\.html$/, "")] = fs.readFileSync(file, "utf8");
    }
  };
  walk(path.join(SITE, "places"));
  return pages;
}

test("every plaque page is linked from a hub page that is not itself a plaque or place page", () => {
  assert.ok(PLAQUES.length > 50, "the plaque index is loaded");
  const linked = new Set();
  for (const html of Object.values(hubPages())) for (const slug of slugsLinkedFrom(html)) linked.add(slug);
  const orphans = PLAQUES.map((p) => p.slug).filter((slug) => !linked.has(slug));
  assert.deepEqual(orphans, [], "plaque pages with no inbound hub link");
});

test("a plaque whose town has a history page is listed on it, including Epping Jaundice research", () => {
  const pages = hubPages();
  const epping = slugsLinkedFrom(pages["/places/epping/history/"] || "");
  assert.ok(epping.has("epping-jaundice-research"), "the Epping history page links the Epping Jaundice research plaque");
  assert.ok(epping.has("epping-charter-market"));
});
