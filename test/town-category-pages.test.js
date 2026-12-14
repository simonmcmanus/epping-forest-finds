"use strict";
// The static town category pages (/towns/<town>/<category>/): the app page itself with the real list swapped in.
// What a visitor (or a crawler) reads before JS boots: which places, in what order, measured from where, and the
// way back to the town page. Checked against the raw places, one at a time, not through the generator's own
// helpers. The live app's side of the same rule is in test/e2e/64-town-category-pages.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const { generate: generateTownPages, listTownPagePaths } = require("../scripts/generate-town-pages.js");
const { generateTownCategoryPages, generateTownWalksPages } = require("../scripts/generate-find-pages.js");
const { collectUrls } = require("../scripts/generate-sitemap.js");
const { loadTowns, townForPoint } = require("../scripts/lib/towns.js");
const { townCategories } = require("../scripts/lib/town-categories.js");
const { loadAppRules, loadPlaces } = require("../scripts/report/map-inventory.js");

const ROOT = path.join(__dirname, "..");
const RULES = loadAppRules();
const TOWNS = loadTowns(ROOT);
const PLACES = loadPlaces(RULES, ROOT);
const CATEGORIES = townCategories(RULES);

// One throwaway site: data (symlinked), the real app.html, then both town generators.
const SITE = fs.mkdtempSync(path.join(os.tmpdir(), "town-category-pages-"));
fs.symlinkSync(path.join(ROOT, "data"), path.join(SITE, "data"));
fs.copyFileSync(path.join(ROOT, "app.html"), path.join(SITE, "app.html"));
fs.writeFileSync(path.join(SITE, "index.html"), "<html></html>");
fs.mkdirSync(path.join(SITE, "reports"));
generateTownPages(SITE);
const WRITTEN = generateTownCategoryPages(SITE);
const WALK_PAGES = generateTownWalksPages(SITE);

const pageFile = (town, category) => path.join(SITE, "towns", town.slug, category.slug, "index.html");
const readPage = (town, category) => fs.readFileSync(pageFile(town, category), "utf8");

// The places a category lists in a town, worked out from the raw places.
function expectedPlaces(town, category) {
  return PLACES.filter((place) => {
    const key = RULES.placeLabelFilterKey(place);
    if (!key || !category.filterKeys.includes(key)) return false;
    const owner = townForPoint(TOWNS, Number(place.longitude), Number(place.latitude));
    return Boolean(owner) && owner.slug === town.slug;
  });
}

// The cards of the list: { name, address, chip, lat, lon } in page order.
function cards(html) {
  const section = html.slice(html.indexOf('<section class="nearby-category-results"'));
  return [...section.matchAll(/<li>(<(?:a|div) class="nearest-item[\s\S]*?)<\/li>/g)].map((match) => {
    const card = match[1];
    const text = (re) => { const m = re.exec(card); return m ? m[1] : null; };
    return {
      name: text(/class="nearest-name">([^<]*)</),
      address: text(/class="nearest-address">([^<]*)</),
      chip: text(/class="walk-chip">([^<·]*)·/),
      lat: Number(text(/data-item-lat="([^"]+)"/)),
      lon: Number(text(/data-item-lon="([^"]+)"/)),
    };
  });
}
const decode = (value) => String(value || "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");

test("a category page exists for exactly the (town, category) pairs that have places", () => {
  const expected = [];
  for (const town of TOWNS) for (const category of CATEGORIES) if (expectedPlaces(town, category).length > 0) expected.push(`${town.slug}/${category.slug}`);
  assert.deepEqual(WRITTEN.map(({ town, category }) => `${town.slug}/${category.slug}`), expected);
  assert.ok(expected.length > 20, "there are real pages to check");
  for (const town of TOWNS) {
    for (const category of CATEGORIES) {
      const should = expectedPlaces(town, category).length > 0;
      assert.equal(fs.existsSync(pageFile(town, category)), should, `${town.slug}/${category.slug}: page exists only with places`);
    }
  }
});

test("a category page lists only the places inside the town and in the category, nearest the town centre first", () => {
  for (const { town, category } of WRITTEN) {
    const html = readPage(town, category);
    const listed = cards(html);
    const expected = expectedPlaces(town, category)
      .map((place) => ({ place, metres: RULES.distanceMetres(town.centre.lat, town.centre.lon, Number(place.latitude), Number(place.longitude)) }))
      .sort((a, b) => a.metres - b.metres);
    assert.equal(listed.length, expected.length, `${town.slug}/${category.slug}: every place, once`);
    // The order is by distance from the centre: the listed positions, measured independently, never get closer.
    const metres = listed.map((card) => RULES.distanceMetres(town.centre.lat, town.centre.lon, card.lat, card.lon));
    for (let i = 1; i < metres.length; i += 1) assert.ok(metres[i] >= metres[i - 1] - 1e-6, `${town.slug}/${category.slug}: nearest first`);
    // Each listed position is a real place of this town and category.
    for (const card of listed) {
      const place = expected.find(({ place: candidate }) => Math.abs(Number(candidate.latitude) - card.lat) < 1e-9 && Math.abs(Number(candidate.longitude) - card.lon) < 1e-9
        && (candidate.name || candidate.categoryLabel || "Local place") === decode(card.name));
      assert.ok(place, `${town.slug}/${category.slug}: "${card.name}" belongs here`);
      assert.equal(townForPoint(TOWNS, card.lon, card.lat).slug, town.slug, "and is inside the town's border");
    }
  }
});

test("a place's distance is measured from the town centre, in the app's own distance format", () => {
  for (const { town, category } of WRITTEN) {
    const listed = cards(readPage(town, category));
    for (const card of listed) {
      const metres = RULES.distanceMetres(town.centre.lat, town.centre.lon, card.lat, card.lon);
      assert.equal(card.chip.trim(), RULES.formatDistance(metres), `${town.slug}/${category.slug}: ${card.name}`);
    }
  }
});

test("a place's address is shown when the data has one, and not made up when it does not", () => {
  const { loadBusinessIndex } = require("../scripts/generate-business-pages.js");
  const businessAddress = new Map(loadBusinessIndex().map((entry) => [entry.id, entry.address]));
  let withAddress = 0;
  let withoutAddress = 0;
  for (const { town, category } of WRITTEN) {
    const candidates = expectedPlaces(town, category);
    for (const card of cards(readPage(town, category))) {
      const sameSpot = candidates.filter((place) => Math.abs(Number(place.latitude) - card.lat) < 1e-9 && Math.abs(Number(place.longitude) - card.lon) < 1e-9
        && (place.name || place.categoryLabel || "Local place") === decode(card.name));
      assert.ok(sameSpot.length > 0, `${card.name} is a place of ${town.slug}/${category.slug}`);
      const known = sameSpot.flatMap((place) => [place.address, businessAddress.get(place.id)]).filter(Boolean);
      if (card.address) { withAddress += 1; assert.ok(known.includes(decode(card.address)), `${card.name}: the address is the data's`); }
      else { withoutAddress += 1; assert.deepEqual(known, [], `${card.name}: no address shown only when the data has none`); }
    }
  }
  assert.ok(withAddress > 0 && withoutAddress > 0, "both kinds of place are on real pages");
});

test("the page's count equals the town page's button and the heading says it", () => {
  for (const { town, category, count } of WRITTEN) {
    const townPage = fs.readFileSync(path.join(SITE, "towns", town.slug, "index.html"), "utf8");
    const button = new RegExp(`<a class="count-btn" href="/towns/${town.slug}/${category.slug}/">[\\s\\S]*?<span class="count-n">(\\d+) nearby</span>`).exec(townPage);
    assert.ok(button, `${town.slug}/${category.slug}: the town page links here`);
    assert.equal(Number(button[1]), count);
    const html = readPage(town, category);
    assert.equal(cards(html).length, count);
    assert.match(html, new RegExp(`<h2 id="inspectorTitle">${category.label} in ${town.name}</h2>`));
    assert.match(html, new RegExp(`<p id="inspectorType" class="type">${count} ${count === 1 ? category.singular : category.noun} in the (?:parish|area)</p>`));
  }
});

test("every category page has a visible link back to its town page, and no rewards", () => {
  for (const { town, category } of WRITTEN) {
    const html = readPage(town, category);
    const crumb = new RegExp(`<a class="town-crumb-link" href="/towns/${town.slug}/" data-full-nav>[\\s\\S]*?<span>‹ ${town.name}</span></a><span class="town-crumb-note">${town.story ? "Town page and story" : "Town page"}</span>`);
    assert.match(html, crumb, `${town.slug}/${category.slug}: breadcrumb to the town page`);
    // The breadcrumb comes before the filter rail and the list, at the top of the panel.
    assert.ok(html.indexOf("town-crumb") < html.indexOf('class="filter-rail'), "above the rail");
    const content = html.slice(html.indexOf('<div class="town-crumb">'), html.indexOf("</section>", html.indexOf('<section class="nearby-category-results"')));
    // Place names and addresses are the data's own words (a pub may be called "Point Cocktails").
    const text = content.replace(/<span class="nearest-(?:name|address)">[^<]*<\/span>/g, " ").replace(/<[^>]+>/g, " ");
    assert.ok(!/\b(coins?|points?|badges?|rewards?|quests?|leaderboard)\b/i.test(text), `${town.slug}/${category.slug}: no rewards in the list`);
  }
});

test("each page has its own title, description and canonical, is indexable and is a sitemap URL", () => {
  const titles = new Set();
  const descriptions = new Set();
  const canonicals = new Set();
  const sitemap = new Set(collectUrls(SITE).map((url) => url.loc));
  for (const { town, category, count } of WRITTEN) {
    const html = readPage(town, category);
    const title = /<title>([^<]*)<\/title>/.exec(html)[1];
    const description = /<meta name="description" content="([^"]*)">/.exec(html)[1];
    const canonical = /<link rel="canonical" href="([^"]*)">/.exec(html)[1];
    assert.equal(canonical, `https://www.eppingforestfinds.uk/towns/${town.slug}/${category.slug}/`);
    assert.ok(title.includes(town.name) && title.startsWith(String(count)), `${title}: says what and where`);
    assert.ok(!/noindex/i.test(html), "indexable");
    assert.equal((html.match(/<link rel="canonical"/g) || []).length, 1);
    assert.match(html, new RegExp(`<meta property="og:url" content="${canonical.replace(/[.]/g, "\\.")}">`));
    assert.ok(sitemap.has(`/towns/${town.slug}/${category.slug}/`), `${canonical} is in the sitemap`);
    for (const [set, value] of [[titles, title], [descriptions, description], [canonicals, canonical]]) {
      assert.ok(!set.has(value), `unique: ${value}`);
      set.add(value);
    }
  }
});

test("a category page is the app page itself: the same scripts and markup, with the town script loaded", () => {
  const appHtml = fs.readFileSync(path.join(ROOT, "app.html"), "utf8");
  const scripts = (html) => [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(scripts(appHtml).includes("js/towns.js"), "the app loads js/towns.js");
  for (const { town, category } of WRITTEN.slice(0, 6)) {
    assert.deepEqual(scripts(readPage(town, category)), scripts(appHtml));
    assert.ok(readPage(town, category).includes('<base href="/">'));
  }
});

test("the category generator leaves the town pages alone, and the town generator leaves the category pages alone", () => {
  const town = TOWNS[0];
  const townFile = path.join(SITE, "towns", town.slug, "index.html");
  const before = fs.readFileSync(townFile, "utf8");
  generateTownCategoryPages(SITE);
  assert.equal(fs.readFileSync(townFile, "utf8"), before, "town page untouched");
  const category = WRITTEN.find((entry) => entry.town.slug === town.slug).category;
  const mark = fs.readFileSync(pageFile(town, category), "utf8");
  generateTownPages(SITE);
  assert.equal(fs.readFileSync(pageFile(town, category), "utf8"), mark, "category page untouched");
  assert.ok(listTownPagePaths(SITE).includes(`/towns/${town.slug}/${category.slug}/`));
});

test("js/towns.js loads as a plain browser script and places a point in the same town as the build does", () => {
  const context = { console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "towns.js"), "utf8"), context, { filename: "js/towns.js" });
  const browserTownForPoint = vm.runInContext("townForPoint", context);
  const browserRoute = vm.runInContext("townCategoryRoute", context);
  let checked = 0;
  for (const place of PLACES) {
    const lon = Number(place.longitude);
    const lat = Number(place.latitude);
    const build = townForPoint(TOWNS, lon, lat);
    const browser = browserTownForPoint(JSON.parse(JSON.stringify(TOWNS)), lon, lat);
    assert.equal(browser ? browser.slug : null, build ? build.slug : null);
    checked += 1;
  }
  assert.ok(checked > 1000);
  assert.deepEqual(JSON.parse(JSON.stringify(browserRoute("/towns/loughton/pubs/"))).townSlug, "loughton");
  assert.equal(browserRoute("/towns/loughton/"), null, "the town page itself is not a category");
  assert.equal(browserRoute("/towns/loughton/unknown/"), null, "an unknown category is not one");
  assert.equal(browserRoute("/nearby/pubs/"), null);
});

test("a category page of an approximate-boundary town counts places 'in the area', an exact one 'in the parish'", () => {
  let approximate = 0;
  let exact = 0;
  for (const { town, category } of WRITTEN) {
    const html = readPage(town, category);
    const line = /<[^>]*>(\d+ [^<]*? in the (?:area|parish))</.exec(html);
    assert.ok(line, `${town.slug}/${category.slug}: a count line`);
    if (town.borderQuality === "approximate") { approximate += 1; assert.match(line[1], /in the area$/, `${town.slug}/${category.slug}`); }
    else if (town.parish) { exact += 1; assert.match(line[1], /in the parish$/, `${town.slug}/${category.slug}`); }
  }
  assert.ok(approximate > 0 && exact > 0);
});

// Pins the intended access for the empty-category rewrite (netlify.toml sends /towns/:town/<category>/ to /app.html when
// no page was generated). The alpha gate's edge function matches the requested path, before rewrites, and lists exact
// paths: a town category path is therefore public, exactly like the generated /nearby/<slug>/ and /find/<slug>/ pages
// (public by design, spec/spec-alpha-access.md). If the owner wants these closed, the gate's path list must change; this
// test then fails and says so.
test("empty town category paths are outside the alpha gate, like the generated /nearby/<slug>/ pages", async () => {
  const { pathToFileURL } = require("node:url");
  const { config } = await import(pathToFileURL(path.join(__dirname, "..", "netlify", "edge-functions", "alpha-gate.js")).href);
  const gated = (pathname) => config.path.includes(pathname);
  for (const pathname of ["/towns/loughton/walks/", "/towns/loughton/pubs/", "/towns/theydon-bois/history/", "/nearby/pubs/", "/nearby/pubs", "/find/042/"]) {
    assert.equal(gated(pathname), false, `${pathname} is public`);
  }
  assert.equal(gated("/app.html"), true, "the app shell itself stays gated");
  assert.equal(gated("/nearby"), true);
  const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
  const rewritten = [...toml.matchAll(/from = "(\/towns\/:town\/[a-z]+\/)"\s+to = "\/app\.html"/g)].map((m) => m[1]);
  assert.equal(rewritten.length, 6, "one app rewrite per town category, and one for the town walks page");
});

test("every town has a walks page: the app page itself with its walks, or an empty state that is noindex and not in the sitemap", () => {
  assert.equal(WALK_PAGES.length, TOWNS.length);
  const walks = require("../data/walks.json").walks;
  const sitemap = new Set(collectUrls(SITE).map((url) => url.loc));
  for (const { town, count } of WALK_PAGES) {
    const html = fs.readFileSync(path.join(SITE, "towns", town.slug, "walks", "index.html"), "utf8");
    assert.match(html, /<script src="js\/app\.js/, `${town.slug}: it is the app page`);
    assert.match(html, new RegExp(`<link rel="canonical" href="https://www\\.eppingforestfinds\\.uk/towns/${town.slug}/walks/">`));
    const own = walks.filter((walk) => walk.town === town.slug);
    assert.equal(count, own.length);
    for (const walk of own) assert.ok(html.includes(walk.title.replace(/'/g, "&#39;")), `${town.slug}: lists ${walk.title}`);
    for (const walk of walks.filter((candidate) => candidate.town !== town.slug)) assert.ok(!html.includes(`>${walk.title.replace(/'/g, "&#39;")}<`), `${town.slug}: not ${walk.title}`);
    const section = html.slice(html.indexOf('<section class="nearby-walks"'), html.indexOf("</section>", html.indexOf('<section class="nearby-walks"')));
    assert.ok(section.length > 50);
    assert.doesNotMatch(section, /\bcoins?\b/i);
    assert.equal(/<meta name="robots" content="noindex">/.test(html), own.length === 0);
    assert.equal(sitemap.has(`/towns/${town.slug}/walks/`), own.length > 0, `${town.slug}: sitemap lists a walks page only when it has walks`);
    if (!own.length) assert.match(html, new RegExp(`No walks start in ${town.name}`));
  }
  assert.ok(WALK_PAGES.some((page) => page.count === 0) && WALK_PAGES.some((page) => page.count > 0));
});

test("JSON-LD in a generated page cannot be closed early: a '<' in the data is written as \\u003c", () => {
  const { jsonLdText } = require("../scripts/generate-find-pages.js");
  const text = jsonLdText({ name: "</script><b>x" });
  assert.ok(!text.includes("<"));
  assert.deepEqual(JSON.parse(text), { name: "</script><b>x" });
  for (const entry of WALK_PAGES) {
    const html = fs.readFileSync(path.join(SITE, "towns", entry.town.slug, "walks", "index.html"), "utf8");
    for (const block of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) assert.ok(!block[1].includes("<"), `${entry.town.slug} walks page`);
  }
});
