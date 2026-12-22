// What a search engine reads from every URL in the sitemap: the <title> and meta description of the page it is served.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const find = require("../scripts/generate-find-pages.js");
const business = require("../scripts/generate-business-pages.js");
const { collectUrls } = require("../scripts/generate-sitemap.js");
const { buildIndexHtml, listReportFiles } = require("../scripts/generate-reports-index.js");

const ROOT = path.join(__dirname, "..");
const ORIGIN = "https://www.eppingforestfinds.uk";

const decode = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const titleOf = (html) => decode((/<title>([^<]*)<\/title>/.exec(html) || [])[1] || "");
const descriptionOf = (html) => decode((/<meta name="description" content="([^"]*)"/.exec(html) || [])[1] || "");
const canonicalOf = (html) => (/<link rel="canonical" href="([^"]*)"/.exec(html) || [])[1] || "";

let cached;
/** Builds the public site into a temporary directory, as `npm run build` does, and reads back every sitemap URL. */
function site() {
  if (cached) return cached;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seo-"));
  for (const name of ["app.html", "index.html", "terms.html"]) fs.copyFileSync(path.join(ROOT, name), path.join(dir, name));
  for (const name of ["data", "reports"]) fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, "reports", "index.html"), buildIndexHtml(listReportFiles(path.join(dir, "reports"))));
  find.generate(dir);
  find.generateTownCategoryPages(dir);
  find.generateTownNearbyPages(dir);
  find.generateTownHubPages(dir);
  find.generateTownsIndexPage(dir);
  business.generate(dir);
  const pages = [];
  for (const { loc } of collectUrls(dir)) {
    const file = path.join(dir, loc.endsWith("/") ? `${loc}index.html` : loc);
    if (!fs.existsSync(file)) continue; // /contribute is not a file of its own
    const html = fs.readFileSync(file, "utf8");
    pages.push({ loc, title: titleOf(html), description: descriptionOf(html), canonical: canonicalOf(html), html });
  }
  cached = { dir, pages };
  return cached;
}

test.after(() => { if (cached) fs.rmSync(cached.dir, { recursive: true, force: true }); });

test("every sitemap page has its own title, so no two search results read the same", () => {
  const byTitle = new Map();
  for (const { loc, title } of site().pages) {
    assert.ok(title, `${loc} has a title`);
    byTitle.set(title.toLowerCase(), [...(byTitle.get(title.toLowerCase()) || []), loc]);
  }
  assert.ok(site().pages.length > 1500, `${site().pages.length} pages checked`);
  assert.deepEqual([...byTitle].filter(([, locs]) => locs.length > 1), []);
});

test("a search result title fits in 60 characters unless the place's own name does not", () => {
  const long = site().pages.filter((page) => page.title.length > 60);
  // Only a title cut down to the name (and where it is, to tell it from its namesakes) may run over.
  for (const { title } of long) assert.doesNotMatch(title, / – |Epping Forest Finds/, title);
  assert.ok(long.length < 10, long.map((page) => page.title).join("\n"));
});

test("no place page claims in its title that the place is in Epping Forest", () => {
  for (const { loc, title } of site().pages) {
    if (/^\/(find|plaques|nearby|places)\//.test(loc)) assert.doesNotMatch(title, /\bin Epping Forest\b/, loc);
  }
});

test("every sitemap page has a description of at most 160 characters that does not stop mid-word", () => {
  for (const { loc, description } of site().pages) {
    assert.ok(description.length > 0, `${loc} has a description`);
    assert.ok(description.length <= 160, `${loc}: ${description.length} characters: ${description}`);
    assert.match(description, /[.!?…)"']$/, `${loc}: ends a sentence or says it was cut: ${description}`);
  }
});

test("the terms page and every Ledger edition name their own address as canonical", () => {
  const pages = site().pages.filter(({ loc }) => loc === "/terms.html" || loc.startsWith("/reports/"));
  assert.ok(pages.length > 3);
  for (const { loc, canonical } of pages) assert.equal(canonical, `${ORIGIN}${loc}`);
});

test("without JavaScript the app shell says it needs it and links to the places list; the generated pages, which work without, do not", () => {
  const app = fs.readFileSync(path.join(ROOT, "app.html"), "utf8");
  const notice = (/<noscript>([\s\S]*?)<\/noscript>/.exec(app) || [])[1] || "";
  assert.match(notice, /needs JavaScript/);
  assert.match(notice, /href="\/places\/"/);
  for (const { loc, html } of site().pages) assert.doesNotMatch(html, /needs JavaScript/, loc);
  assert.doesNotMatch(fs.readFileSync(path.join(site().dir, "nearby-index.html"), "utf8"), /needs JavaScript/);
});
