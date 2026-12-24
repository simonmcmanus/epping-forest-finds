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
const metaOf = (html, key) => decode((new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`).exec(html) || [])[1] || "");
const descriptionOf = (html) => metaOf(html, "description");
const canonicalOf = (html) => (/<link rel="canonical" href="([^"]*)"/.exec(html) || [])[1] || "";

let cached;
/** Builds the public site into a temporary directory, as `npm run build` does, and reads back every sitemap URL. */
function site() {
  if (cached) return cached;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seo-"));
  for (const name of ["app.html", "index.html", "terms.html"]) fs.copyFileSync(path.join(ROOT, name), path.join(dir, name));
  for (const name of ["contribute", "data", "reports"]) fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, "reports", "index.html"), buildIndexHtml(listReportFiles(path.join(dir, "reports"))));
  find.generate(dir);
  find.generateTownCategoryPages(dir);
  find.generateTownNearbyPages(dir);
  find.generateTownHubPages(dir);
  find.generateTownsIndexPage(dir);
  business.generate(dir);
  const pages = [];
  for (const { loc } of collectUrls(dir)) {
    // A trailing-slash address and an extensionless one (/contribute) are both served from their folder's index.html.
    const file = path.join(dir, path.extname(loc) ? loc : `${loc}/index.html`);
    assert.ok(fs.existsSync(file), `${loc} is in the sitemap but has no file at ${file}`);
    const html = fs.readFileSync(file, "utf8");
    pages.push({ loc, title: titleOf(html), description: descriptionOf(html), canonical: canonicalOf(html), html });
  }
  cached = { dir, pages };
  return cached;
}

test.after(() => { if (cached) fs.rmSync(cached.dir, { recursive: true, force: true }); });

test("the sitemap check reads /contribute too", () => {
  assert.ok(site().pages.some((page) => page.loc === "/contribute"));
});

test("a shared link is headed by the same title as the search result", () => {
  for (const { loc, title, html } of site().pages) {
    const shared = metaOf(html, "og:title");
    assert.equal(shared, title, loc);
  }
  const nearby = fs.readFileSync(path.join(site().dir, "nearby-index.html"), "utf8");
  assert.equal(metaOf(nearby, "og:title"), titleOf(nearby));
});

test("a category page says its places are near Epping Forest, not in it", () => {
  for (const { loc, description, html } of site().pages.filter((page) => page.loc.startsWith("/nearby/"))) {
    assert.doesNotMatch(description, /\bin Epping Forest\b/, loc);
    assert.doesNotMatch(html, /Find all [^<]*\bin Epping Forest\b/, loc);
  }
});

test("a Ledger edition's search description reads as whole sentences and says what its link preview says", () => {
  const editions = site().pages.filter(({ loc }) => loc.startsWith("/reports/epping-forest-ledger-"));
  assert.ok(editions.length > 3);
  for (const { loc, description, html } of editions) {
    // "and 5 more" may only close a list of town names, never stand in for the rest of a sentence.
    if (/\band \d+ more\b/.test(description)) assert.match(description, /^Epping Forest news\b.* around [A-Z][A-Za-z ,]* and \d+ more\./, loc);
    const preview = metaOf(html, "og:description");
    if (!preview || preview === description) continue;
    if (/^Epping Forest news\b/.test(description)) {
      assert.equal(description.split(" around ")[0], preview.split(" around ")[0], loc);
    } else {
      assert.ok(preview.startsWith(`${description} `) && /[.!?]$/.test(description), `${loc}: ${description}`);
    }
  }
});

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

test("a shared link to the terms page previews its title, description, address and the social image", () => {
  const terms = site().pages.find((page) => page.loc === "/terms.html");
  const contribute = site().pages.find((page) => page.loc === "/contribute");
  assert.equal(metaOf(terms.html, "og:title"), terms.title);
  assert.equal(metaOf(terms.html, "og:description"), terms.description);
  assert.equal(metaOf(terms.html, "og:url"), terms.canonical);
  for (const key of ["og:type", "og:site_name", "og:locale", "og:image", "twitter:card"]) {
    assert.ok(metaOf(terms.html, key), `terms.html has ${key}`);
    assert.equal(metaOf(terms.html, key), metaOf(contribute.html, key), key);
  }
});

test("the admin dashboard, the cache reset page and the palette lab ask search engines not to index them", () => {
  for (const name of ["admin.html", "nuke.html", "dev/palette-lab.html"]) {
    assert.match(metaOf(fs.readFileSync(path.join(ROOT, name), "utf8"), "robots"), /\bnoindex\b/, name);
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

const SOCIAL_CARD = `${ORIGIN}/assets/home/epping-longhorns-social.jpg`;
const SOCIAL_ALT = "GPS-collared English Longhorn cattle grazing in Epping Forest.";

test("a shared link to any public page previews the wide longhorn photograph, not the square app icon", () => {
  const dir = site().dir;
  const pages = [...site().pages,
    ...["app.html", "nearby-index.html", path.join("reports", "index.html")].map((file) => ({ loc: file, html: fs.readFileSync(path.join(dir, file), "utf8") }))];
  for (const { loc, html } of pages) {
    assert.equal(metaOf(html, "og:image"), SOCIAL_CARD, loc);
    assert.equal((html.match(/<meta property="og:image"/g) || []).length, 1, loc);
    assert.equal(metaOf(html, "og:image:width"), "1200", loc);
    assert.equal(metaOf(html, "og:image:height"), "630", loc);
    assert.equal(metaOf(html, "og:image:alt"), SOCIAL_ALT, loc);
    assert.equal(metaOf(html, "twitter:card"), "summary_large_image", loc);
    assert.equal(metaOf(html, "twitter:image"), SOCIAL_CARD, loc);
    assert.equal(metaOf(html, "twitter:image:alt"), SOCIAL_ALT, loc);
  }
});

test("a Ledger edition is headed by the publication's name and the date", () => {
  const editions = site().pages.filter(({ loc }) => loc.startsWith("/reports/epping-forest-ledger-"));
  for (const { loc, html } of editions) {
    const headings = html.match(/<h1[^>]*>[\s\S]*?<\/h1>/g) || [];
    assert.equal(headings.length, 1, loc);
    assert.match(headings[0].replace(/<[^>]+>/g, "").trim(), /^Epping Forest Ledger, [A-Z][a-z]+day, \d{1,2} [A-Z][a-z]+ \d{4}$/, loc);
  }
});

test("the homepage's search data sends people to a page that is open to everyone", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(data["@graph"].find((node) => node["@type"] === "SoftwareApplication").url, `${ORIGIN}/`);
});

test("the private tool pages ask search engines not to index them", () => {
  for (const file of ["admin.html", "nuke.html", "dev/palette-lab.html"]) {
    assert.equal(metaOf(fs.readFileSync(path.join(ROOT, file), "utf8"), "robots"), "noindex", file);
  }
});
