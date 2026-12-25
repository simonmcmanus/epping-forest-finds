// The release version is part of every script and stylesheet URL the app's pages ask for, so a cache that
// still holds an older release's file can never answer for a newer page. Asserts what a browser would request.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { makeTempDir } = require("./helpers/make-temp-dir");

const { readReleaseVersion, stampAssetUrls } = require("../scripts/release-version.js");
const { stampPages } = require("../scripts/stamp-release-version.js");
const { generate } = require("../scripts/generate-business-pages.js");
const { injectDevTools } = require("../scripts/strip-dev-tools.js");

const ROOT = path.join(__dirname, "..");

// Every same-site script and stylesheet URL a page asks the browser for.
function assetUrls(html) {
  const urls = [];
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/gi) || []) {
    const isScript = /^<script/i.test(tag);
    if (!isScript && !/rel="stylesheet"/i.test(tag)) continue;
    const url = (new RegExp(`${isScript ? "src" : "href"}="([^"]+)"`).exec(tag) || [])[1];
    if (url && !/^(?:[a-z]+:)?\/\//i.test(url)) urls.push(url);
  }
  return urls;
}

function siteCopy() {
  const dir = makeTempDir("release-version-");
  fs.mkdirSync(path.join(dir, "js"));
  fs.copyFileSync(path.join(ROOT, "app.html"), path.join(dir, "app.html"));
  fs.copyFileSync(path.join(ROOT, "js", "app-cache-version.js"), path.join(dir, "js", "app-cache-version.js"));
  return dir;
}

test("the release version is read from the cache-version marker", () => {
  assert.match(readReleaseVersion(ROOT), /^v\d+$/);
  assert.equal(readReleaseVersion(os.tmpdir()), "", "no marker, no version");
});

test("every same-site script and stylesheet URL carries the release; other sites' do not", () => {
  const html = [
    '<link rel="stylesheet" href="css/base.css">',
    '<link rel="stylesheet" href="https://fonts.example/x.css">',
    '<link rel="icon" href="tree-icon.svg">',
    '<script src="/cookie-consent.js" defer></script>',
    '<script src="js/app.js"></script>',
    '<script src="https://cdn.example/lib.js"></script>',
    "<script>inline()</script>",
  ].join("\n");
  const stamped = stampAssetUrls(html, "v7");
  assert.deepEqual(assetUrls(stamped), ["css/base.css?v=v7", "/cookie-consent.js?v=v7", "js/app.js?v=v7"]);
  assert.match(stamped, /href="tree-icon\.svg">/, "an icon is not a script or stylesheet");
  assert.equal(stampAssetUrls(stamped, "v7"), stamped, "stamping twice changes nothing");
  assert.equal(stampAssetUrls(html, ""), html, "no version leaves the page alone");
});

test("the build stamps app.html: every script and stylesheet asks for the current release", () => {
  const dir = siteCopy();
  assert.ok(assetUrls(fs.readFileSync(path.join(dir, "app.html"), "utf8")).length >= 50);
  assert.deepEqual(stampPages(dir), ["app.html"]);
  const version = readReleaseVersion(dir);
  const urls = assetUrls(fs.readFileSync(path.join(dir, "app.html"), "utf8"));
  assert.ok(urls.length >= 50);
  for (const url of urls) assert.ok(url.endsWith(`?v=${version}`), `${url} should name release ${version}`);
  assert.deepEqual(stampPages(dir), [], "a second run has nothing to do");
});

test("generated pages ask for the current release's scripts and stylesheets, even from an unstamped app.html", () => {
  const dir = siteCopy();
  fs.mkdirSync(path.join(dir, "data"));
  fs.writeFileSync(path.join(dir, "data", "forest-events.json"), JSON.stringify({ entries: [] }));
  const index = [{ slug: "the-oak-cafe", key: "cafes", groupKey: "food", name: "The Oak Café", address: null, phone: null, website: null, lat: 51.6501, lon: 0.0501, distanceToForestBoundaryMetres: 80, openingHours: null, summary: null, verifiedAt: null, id: "node/2" }];
  generate(dir, index, []);
  const html = fs.readFileSync(path.join(dir, "find", "the-oak-cafe", "index.html"), "utf8");
  const version = readReleaseVersion(dir);
  const local = assetUrls(html).filter((url) => /^(?:js|css)\/|^\/(?:js|css)\//.test(url));
  assert.ok(local.length >= 50);
  for (const url of local) assert.ok(url.endsWith(`?v=${version}`), `${url} should name release ${version}`);
});

test("the preview's dev tools still go in front of a stamped native script", () => {
  const html = stampAssetUrls('<head><script src="js/native.js"></script></head>', "v7");
  const out = injectDevTools(html);
  assert.match(out, /fake-tree\.js"><\/script>\s*<script src="js\/native\.js\?v=v7">/);
});
