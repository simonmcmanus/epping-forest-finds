"use strict";
// Walks are a beta feature: no public static page carries a walk. The build writes no /walks/<id>/ page, removes any an earlier build
// left, lists none in the sitemap, and no generated public page links to /walks. spec/spec-alpha-access.md, spec/spec-marketing.md.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir } = require("./helpers/make-temp-dir");

const generator = require("../scripts/generate-find-pages.js");
const { collectUrls } = require("../scripts/generate-sitemap.js");

const ROOT = path.join(__dirname, "..");

function tmpSite() {
  return makeTempDir("walk-pages-");
}

test("the generator no longer offers a way to write a walk page", () => {
  for (const name of ["generateWalkPages", "renderWalkPage", "collectWalkPages", "listWalkPagePaths"]) {
    assert.equal(generator[name], undefined, `${name} is gone`);
  }
});

test("a walk page left by an earlier build is removed", () => {
  const site = tmpSite();
  fs.mkdirSync(path.join(site, "walks", "old-walk"), { recursive: true });
  fs.writeFileSync(path.join(site, "walks", "old-walk", "index.html"), "<html>walk</html>");
  generator.removeStaleWalkPages(site);
  assert.ok(!fs.existsSync(path.join(site, "walks")), "walks/ is gone");
});

test("the sitemap lists no walk URL, even when walk pages sit on disk", () => {
  const site = tmpSite();
  fs.mkdirSync(path.join(site, "walks", "old-walk"), { recursive: true });
  fs.writeFileSync(path.join(site, "walks", "old-walk", "index.html"), "<html>walk</html>");
  assert.ok(!collectUrls(site).some((entry) => /^\/walks/.test(entry.loc)));
});

test("no built public page links to /walks (a beta feature the live app adds for beta visitors)", () => {
  const offenders = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.name === "index.html" && /href="\/walks/.test(fs.readFileSync(full, "utf8"))) offenders.push(path.relative(ROOT, full));
    }
  };
  for (const dir of ["places", "find", "plaques", "nearby"]) if (fs.existsSync(path.join(ROOT, dir))) visit(path.join(ROOT, dir));
  assert.deepEqual(offenders, []);
});
