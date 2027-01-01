"use strict";
// The static town category pages (/places/<town>/<category>/): the app page itself with the real list swapped in.
// What a visitor (or a crawler) reads before JS boots: which places, in what order, measured from where, and the
// way back to the town page. Checked against the raw places, one at a time, not through the generator's own
// helpers. The live app's side of the same rule is in test/e2e/64-town-category-pages.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir } = require("./helpers/make-temp-dir");
const vm = require("node:vm");

const { generateTownHubPages: generateTownPages, listTownPagePaths } = require("../scripts/generate-find-pages.js");
const { generateTownCategoryPages, removeStaleTownWalksPages } = require("../scripts/generate-find-pages.js");
const { collectUrls } = require("../scripts/generate-sitemap.js");
const { loadTowns, townForPoint } = require("../scripts/lib/towns.js");
const { townCategories } = require("../scripts/lib/town-categories.js");
const { loadAppRules, loadPlaces } = require("../scripts/report/map-inventory.js");

const ROOT = path.join(__dirname, "..");
const RULES = loadAppRules();
const TOWNS = loadTowns(ROOT);
const PLACES = loadPlaces(RULES, ROOT);
const CATEGORIES = townCategories(RULES);

// The notable trees tile counts the veteran trees and the public and protected ones, as the generator reads them.
const TOWN_TREE_INDEX = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "town-trees", "index.json"), "utf8"));
function notableTrees(town) {
  const counts = (TOWN_TREE_INDEX.towns || {})[town.slug] || {};
  return (Number(town.treeCount) || 0) + (Number(counts.ordinary) || 0) + (Number(counts.protected) || 0);
}

// One throwaway site: data (symlinked), the real app.html, then both town generators.
const SITE = makeTempDir("town-category-pages-");
fs.symlinkSync(path.join(ROOT, "data"), path.join(SITE, "data"));
fs.copyFileSync(path.join(ROOT, "app.html"), path.join(SITE, "app.html"));
fs.writeFileSync(path.join(SITE, "index.html"), "<html></html>");
fs.mkdirSync(path.join(SITE, "reports"));
generateTownPages(SITE);
const WRITTEN = generateTownCategoryPages(SITE);
removeStaleTownWalksPages(SITE);

const pageFile = (town, category) => path.join(SITE, "places", town.slug, category.slug, "index.html");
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

const cardsHtml = (html) => [...html.slice(html.indexOf('<section class="nearby-category-results"')).matchAll(/<li>(<(?:a|div) class="nearest-item[\s\S]*?)<\/li>/g)].map((match) => match[1]);

// The cards of the list: { name, address, distance, lat, lon } in page order.
function cards(html) {
  return cardsHtml(html).map((card) => {
    const text = (re) => { const m = re.exec(card); return m ? m[1] : null; };
    return {
      name: text(/class="nearest-name">([^<]*)</),
      address: text(/class="nearest-address">([^<]*)</),
      distance: text(/class="nearest-walk-values">([^<·]*)·/),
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

test("a category page lists only the places inside the town and in the category, nearest the centre first", () => {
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
      assert.equal(card.distance.trim(), RULES.formatDistance(metres), `${town.slug}/${category.slug}: ${card.name}`);
    }
  }
});

test("static town Nearby and category rows keep their category icons, even for painted places", () => {
  const rows = cardsHtml(readPage(TOWNS.find(({ slug }) => slug === "walthamstow"), CATEGORIES.find(({ slug }) => slug === "history")));
  const icon = (name) => {
    const row = rows.find((card) => decode(/class="nearest-name">([^<]*)</.exec(card)[1]).startsWith(name));
    assert.ok(row, `${name} is listed`);
    const [, src] = /<img[^>]* src="([^"]+)"/.exec(row);
    assert.ok(fs.existsSync(path.join(ROOT, src)), `${name}: ${src} is a picture we ship`);
    return src;
  };
  assert.equal(icon("The Water House"), "data/icons/landmark-museum.png");
  assert.equal(icon("The Ancient House"), "data/icons/historic.png");
  const plaque = icon("Blue Plaque: Winns Terrace");
  assert.ok(!plaque.startsWith("data/icons/places/"), `a plaque keeps its own sign, not ${plaque}`);
  const loughton = cardsHtml(readPage(TOWNS.find(({ slug }) => slug === "loughton"), CATEGORIES.find(({ slug }) => slug === "pubs")));
  const pub = loughton.find((card) => card.includes("The Plume of Feathers"));
  assert.ok(pub, "Plume of Feathers is present in server-rendered Loughton pubs");
  assert.match(pub, /src="data\/icons\/beer\.png"[^>]*alt=""/, "decorative category icon, with the pub name already written in the row");
  assert.doesNotMatch(pub, /data\/icons\/places\//, "no venue painting in a Nearby card");
});

test("a place row shows no street address: name, distance and category only", () => {
  let rows = 0;
  for (const { town, category } of WRITTEN) {
    const html = readPage(town, category);
    assert.doesNotMatch(html, /class="nearest-address"/, `${town.slug}/${category.slug}`);
    rows += cards(html).length;
  }
  assert.ok(rows > 0);
});

test("a category page has the town tabs with Nearby on, the normal rail, and no second category strip", () => {
  for (const { town, category } of WRITTEN) {
    const html = readPage(town, category);
    assert.match(html, /<nav class="town-tabs"[\s\S]*?<a class="town-tab is-on" href="\/places\/[a-z-]+\/nearby\/" data-town-tab="nearby" aria-current="page">Nearby<\/a>/, `${town.slug}/${category.slug}`);
    assert.doesNotMatch(html, /class="town-subchips?"/, `${town.slug}/${category.slug}: no second strip`);
    assert.ok(html.indexOf("town-tabs") < html.indexOf('class="filter-rail'), "tabs above the rail");
  }
});

test("the page's count equals the town page's button and the heading says it", () => {
  for (const { town, category, count } of WRITTEN) {
    const townPage = fs.readFileSync(path.join(SITE, "places", town.slug, "index.html"), "utf8");
    assert.doesNotMatch(townPage, /sits at the edge of Epping Forest/, `${town.slug}: the town page has no opening line`);
    const tile = new RegExp(`<a class="town-stat" href="/places/${town.slug}/${category.slug}/">(?:<span class="town-stat-icon"[^>]*>.*?</span>)?<strong class="town-stat-count">([\\d,]+)</strong> <span class="town-stat-label">[^<]*</span></a>`).exec(townPage);
    // The town page shows the fixed tiles plus the biggest other categories (selectTownStatTiles), so a category has a tile exactly when it is selected.
    const { selectTownStatTiles } = require("../js/towns.js");
    const selected = selectTownStatTiles(WRITTEN.filter((entry) => entry.town.slug === town.slug).map((entry) => ({ key: entry.category.key, count: entry.count }))
      .concat([{ key: "trees", count: notableTrees(town) }]));
    assert.equal(Boolean(tile), selected.some((entry) => entry.key === category.key), `${town.slug}/${category.slug}: the tile is there exactly when the category is selected`);
    if (tile) assert.equal(Number(tile[1].replace(/,/g, "")), count, `${town.slug}/${category.slug}: the tile says ${count}`);
    const html = readPage(town, category);
    assert.equal(cards(html).length, count);
    assert.match(html, new RegExp(`<h1 id="inspectorTitle">${category.label} in ${town.name}</h1>`));
    assert.match(html, new RegExp(`<p id="inspectorType" class="type">${count} ${count === 1 ? category.singular : category.noun} in the (?:parish|area)</p>`));
  }
});

test("every category page has a visible link back to its town page, and no rewards", () => {
  for (const { town, category } of WRITTEN) {
    const html = readPage(town, category);
    const crumb = new RegExp(`<a class="town-crumb-link" href="/places/${town.slug}/" aria-label="Back to ${town.name}"><span aria-hidden="true">‹ ${town.name}</span></a></div>`);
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
    assert.equal(canonical, `https://www.eppingforestfinds.uk/places/${town.slug}/${category.slug}/`);
    assert.ok(title.includes(town.name) && title.startsWith(String(count)), `${title}: says what and where`);
    assert.ok(!/noindex/i.test(html), "indexable");
    assert.equal((html.match(/<link rel="canonical"/g) || []).length, 1);
    assert.match(html, new RegExp(`<meta property="og:url" content="${canonical.replace(/[.]/g, "\\.")}">`));
    assert.ok(sitemap.has(`/places/${town.slug}/${category.slug}/`), `${canonical} is in the sitemap`);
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
  const townFile = path.join(SITE, "places", town.slug, "index.html");
  const before = fs.readFileSync(townFile, "utf8");
  generateTownCategoryPages(SITE);
  assert.equal(fs.readFileSync(townFile, "utf8"), before, "town page untouched");
  const category = WRITTEN.find((entry) => entry.town.slug === town.slug).category;
  const mark = fs.readFileSync(pageFile(town, category), "utf8");
  generateTownPages(SITE);
  assert.equal(fs.readFileSync(pageFile(town, category), "utf8"), mark, "category page untouched");
  assert.ok(listTownPagePaths(SITE).includes(`/places/${town.slug}/${category.slug}/`));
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
  assert.deepEqual(JSON.parse(JSON.stringify(browserRoute("/places/loughton/pubs/"))).townSlug, "loughton");
  assert.equal(browserRoute("/places/loughton/"), null, "the town page itself is not a category");
  assert.equal(browserRoute("/places/loughton/unknown/"), null, "an unknown category is not one");
  assert.equal(browserRoute("/nearby/pubs/"), null);
});

test("a category page of a town that is not a parish counts places 'in the area', a parish 'in the parish'", () => {
  let approximate = 0;
  let exact = 0;
  for (const { town, category } of WRITTEN) {
    const html = readPage(town, category);
    const line = /<[^>]*>(\d+ [^<]*? in the (?:area|parish))</.exec(html);
    assert.ok(line, `${town.slug}/${category.slug}: a count line`);
    if (!town.parish) { approximate += 1; assert.match(line[1], /in the area$/, `${town.slug}/${category.slug}`); }
    else { exact += 1; assert.match(line[1], /in the parish$/, `${town.slug}/${category.slug}`); }
  }
  assert.ok(approximate > 0 && exact > 0);
});

// Pins the intended access for the empty-category rewrite (netlify.toml sends /places/:town/<category>/ to /app.html when
// no page was generated). The alpha gate's edge function matches the requested path, before rewrites, and lists exact
// paths: a town category path is therefore public, exactly like the generated /nearby/<slug>/ and /find/<slug>/ pages
// (public by design, spec/spec-alpha-access.md). If the owner wants these closed, the gate's path list must change; this
// test then fails and says so.
test("empty town category paths are outside the alpha gate, like the generated /nearby/<slug>/ pages", async () => {
  const { pathToFileURL } = require("node:url");
  const { config } = await import(pathToFileURL(path.join(__dirname, "..", "netlify", "edge-functions", "alpha-gate.js")).href);
  const gated = (pathname) => config.path.includes(pathname);
  for (const pathname of ["/places/loughton/walks/", "/places/loughton/pubs/", "/places/theydon-bois/history/", "/nearby/pubs/", "/nearby/pubs", "/find/042/"]) {
    assert.equal(gated(pathname), false, `${pathname} is public`);
  }
  assert.equal(gated("/app.html"), true, "the app shell itself stays gated");
  assert.equal(gated("/nearby"), true);
  const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
  const rewritten = [...toml.matchAll(/from = "(\/places\/:town\/[a-z]+\/)"\s+to = "\/app\.html"/g)].map((m) => m[1]);
  assert.equal(rewritten.length, 7, "one app rewrite per town category, one for the town Nearby tab and one for the town walks page");
});

test("walks are beta only: no town has a generated walks page, and the sitemap lists none", () => {
  const sitemap = collectUrls(SITE).map((url) => url.loc);
  for (const town of TOWNS) {
    assert.ok(!fs.existsSync(path.join(SITE, "places", town.slug, "walks")), `${town.slug}: no walks page on disk`);
    assert.ok(!sitemap.some((loc) => loc.includes(`/places/${town.slug}/walks/`)), `${town.slug}: no walks page in the sitemap`);
  }
});

test("JSON-LD in a generated page cannot be closed early: a '<' in the data is written as \\u003c", () => {
  const { jsonLdText } = require("../scripts/generate-find-pages.js");
  const text = jsonLdText({ name: "</script><b>x" });
  assert.ok(!text.includes("<"));
  assert.deepEqual(JSON.parse(text), { name: "</script><b>x" });
});

// --- /places/<town>/nearby/: the town page's Nearby tab as a real page --------------------------------------------
test("every town has a generated Nearby page: town heading, tab strip with Nearby current, a nearest-first list, own title and canonical, and it is in the sitemap", () => {
  const { generateTownNearbyPages } = require("../scripts/generate-find-pages.js");
  const { collectUrls } = require("../scripts/generate-sitemap.js");
  const written = generateTownNearbyPages(SITE);
  assert.equal(written.length, TOWNS.length);
  const locs = collectUrls(SITE).map((url) => url.loc);
  for (const town of TOWNS) {
    const html = fs.readFileSync(path.join(SITE, "places", town.slug, "nearby", "index.html"), "utf8");
    // The heading is "Places in <Town>"; what is seen of it is the town's name alone, as in the app.
    assert.match(html, new RegExp(`<h1 id="inspectorTitle"><span class="sr-only">Places in </span><span class="town-sheet-name">${town.name}</span></h1>`));
    assert.match(html, new RegExp(`<title>Places in ${town.name} \\| `));
    assert.ok(html.includes(`<link rel="canonical" href="https://www.eppingforestfinds.uk/places/${town.slug}/nearby/">`), "self canonical");
    assert.match(html, /<a class="town-tab is-on" href="[^"]*\/nearby\/" data-town-tab="nearby" aria-current="page">Nearby<\/a>/);
    assert.match(html, /<section class="nearby-category-results" aria-label="Places, nearest the centre first">/);
    assert.doesNotMatch(html, /<h2 id="nearbyResultsHeading">/, "no visible heading over the list");
    assert.match(html, /"@type":"CollectionPage"/);
    assert.ok(locs.some((loc) => loc.endsWith(`/places/${town.slug}/nearby/`)), `${town.slug} nearby is in the sitemap`);
  }
});

test("a Nearby page's ItemList counts what it lists, and a capped page says how many it shows", () => {
  const { generateTownNearbyPages } = require("../scripts/generate-find-pages.js");
  generateTownNearbyPages(SITE);
  for (const town of TOWNS) {
    const html = fs.readFileSync(path.join(SITE, "places", town.slug, "nearby", "index.html"), "utf8");
    const listed = (html.match(/class="nearest-item/g) || []).length;
    const declared = Number(/"numberOfItems":(\d+)/.exec(html)[1]);
    assert.equal(declared, listed, `${town.slug}: numberOfItems is the number of rows rendered`);
    const note = /Showing the nearest (\d+) of (\d+) places/.exec(html);
    if (note) assert.equal(Number(note[1]), declared, `${town.slug}: the visible note names the rows shown`);
  }
});

test("the beta walks pages are kept out of robots.txt reach and the sitemap, with a noindex header", () => {
  const { buildRobotsTxt, collectUrls } = require("../scripts/generate-sitemap.js");
  const robots = buildRobotsTxt();
  assert.ok(robots.includes("Disallow: /walks$") && robots.includes("Disallow: /places/*/walks/"));
  assert.ok(!robots.includes("Disallow: /places/*/nearby/"), "the Nearby tab is a real indexable page");
  const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
  for (const route of ["/walks", "/places/*/walks/"]) {
    assert.match(toml, new RegExp(`for = "${route.replace(/[*/]/g, "\\$&")}"\\s+\\[headers.values\\]\\s+X-Robots-Tag = "noindex"`), `${route} says noindex`);
  }
  assert.ok(!collectUrls(SITE).some((url) => /\/walks\/?$/.test(url.loc)));
});

test("a category page is headed by its town's own signpost, not the forest noticeboard", () => {
  const { town, category } = WRITTEN[0];
  const html = readPage(town, category);
  const span = /<span id="inspectorTitleEmoji"[^>]*>([\s\S]*?)<\/span>/.exec(html);
  assert.ok(span, "the header icon is drawn");
  assert.ok(span[1].includes(`${town.signpost.replace(/-sign$/, "-badge")}.png`), `${town.slug}: header shows ${town.signpost} (the town page header image)`);
  assert.ok(!span[1].includes("epping-forest-sign"), "no generic noticeboard in the header");
});

test("category page rows do not repeat the category label after the distance", () => {
  const { town, category } = WRITTEN[0];
  const html = readPage(town, category);
  const metas = [...html.matchAll(/<span class="nearest-meta">([\s\S]*?)<\/span>(?=\s*<span class="nearest-arrow"|\s*<\/div>)/g)].map((m) => m[1]);
  assert.ok(metas.length > 0);
  for (const meta of metas) assert.ok(!/·[^<]*$/.test(meta.replace(/<span class="nearest-walk">[\s\S]*?<\/span>/, "")), `meta has only the walking metadata: ${meta}`);
});
