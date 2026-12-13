"use strict";
// The public town pages (/towns/<slug>/): what a visitor reads on each one, that it matches the map's own
// data, and that the generated pages, the sitemap and the service worker agree on which URLs exist.
// Pages are rendered in memory from the real data (nothing is written under the repository, except in the one
// test that runs generate() against a throwaway site root).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  buildTownPageContexts,
  renderTownPage,
  generate,
  listTownPagePaths,
  appTownUrl,
  townPagePath,
  formatMetres,
  formatWalkTime,
} = require("../scripts/generate-town-pages.js");
const { collectUrls } = require("../scripts/generate-sitemap.js");
const { townCategories, townCategoryLinks, townCategoryPath, TOWN_CATEGORY_DEFS } = require("../scripts/lib/town-categories.js");
const { gettingThere, RADIUS_METRES } = require("../scripts/lib/town-transport.js");
const { makeView, clipLine, clipRing, simplify, townMapSvg, MAP_SVG_BUDGET_BYTES, loadMapLayers } = require("../scripts/lib/town-map.js");
const { loadTowns, placesByTown, townForPoint, V1_TOWN_SLUGS } = require("../scripts/lib/towns.js");
const { loadAppRules, loadPlaces, buildInventory } = require("../scripts/report/map-inventory.js");
const { collectPages, slugFor: nearbySlugFor } = require("../scripts/generate-find-pages.js");
const { slugFor } = require("../scripts/lib/category-slug.js");
const { TRADITION_LABEL, loadWalks } = require("../scripts/lib/walks.js");

const ROOT = path.join(__dirname, "..");
const RULES = loadAppRules();
const TOWNS = loadTowns(ROOT);
const PLACES = loadPlaces(RULES, ROOT);
const CONTEXTS = buildTownPageContexts(ROOT);
const PAGES = new Map(CONTEXTS.map(({ town, context }) => [town.slug, renderTownPage(town, context)]));

// Flip to true in the stage that generates /towns/<town>/<category>/. Until then the count buttons link to
// pages that do not exist yet, and the test below pins that, so the stage that adds them has to flip this
// (and so has to verify every count button against a real page).
const CATEGORY_PAGES_GENERATED = false;

function attr(tag, name) {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match ? match[1] : null;
}
function hrefs(html) {
  return [...html.matchAll(/<a\b[^>]*>/g)].map((m) => attr(m[0], "href")).filter((h) => h !== null);
}
// The text a reader sees: scripts, styles, svg titles and tags removed, entities decoded.
function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<svg[\s\S]*?<\/svg>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}
// The count buttons: [{ label, count, href }].
function countButtons(html) {
  return [...html.matchAll(/<a class="count-btn" href="([^"]+)">[\s\S]*?<span class="count-label">([^<]+)<\/span><span class="count-n">(\d+) nearby<\/span>/g)]
    .map((m) => ({ href: m[1], label: m[2], count: Number(m[3]) }));
}
function sectionOf(html, headingId) {
  const start = html.indexOf(`<section aria-labelledby="${headingId}"`);
  if (start === -1) return "";
  return html.slice(start, html.indexOf("</section>", start));
}
function renderWith(slug, edit) {
  const entry = CONTEXTS.find(({ town }) => town.slug === slug);
  const { town, context } = edit(entry.town, entry.context);
  return renderTownPage(town, context);
}

// Counts worked out here from the raw places, one place at a time, rather than through the library.
function expectedCounts(town) {
  const counts = {};
  for (const place of PLACES) {
    const key = RULES.placeLabelFilterKey(place);
    if (!key) continue;
    if (townForPoint(TOWNS, Number(place.longitude), Number(place.latitude)) !== town) continue;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}
const HISTORY_KEYS = RULES.FILTER_GROUPS.find((group) => group.key === "history").subfilters.map((s) => s.key);

test("every v1 town gets a page and no other town does", () => {
  assert.deepEqual([...PAGES.keys()].sort(), [...V1_TOWN_SLUGS].sort());
});

test("a town page lists exactly the categories that have places in that town, and nothing else", () => {
  for (const town of TOWNS) {
    const counts = expectedCounts(town);
    const expected = [];
    const add = (label, n) => { if (n > 0) expected.push(`${label}:${n}`); };
    add("Pubs", counts.pubs || 0);
    add("Cafés", counts.cafes || 0);
    add("Restaurants", counts.restaurants || 0);
    add("Shops", counts.shops || 0);
    add("History and plaques", HISTORY_KEYS.reduce((sum, key) => sum + (counts[key] || 0), 0));
    const shown = countButtons(PAGES.get(town.slug)).map((b) => `${b.label}:${b.count}`);
    assert.deepEqual(shown, expected, `${town.slug}: the buttons are the categories with places, with the map's counts`);
  }
});

test("a category with no places in the town gets no button, and no town is shown a zero", () => {
  const html = renderWith("theydon-bois", (town, context) => ({
    town,
    context: { ...context, links: townCategoryLinks(town.slug, { pubs: [], cafes: [] }, townCategories(RULES)) },
  }));
  assert.equal(countButtons(html).length, 0);
  assert.ok(!html.includes("Nearby in Theydon Bois"), "with no categories the whole block is left out");
  for (const html2 of PAGES.values()) assert.ok(!/ 0 nearby/.test(html2), "a zero count is never shown");
});

test("the History and plaques button counts each place once, under the chip the map lists it under", () => {
  const historyBase = RULES.FILTER_GROUPS.find((group) => group.key === "history");
  assert.deepEqual(townCategories(RULES).find((category) => category.key === "history").filterKeys, historyBase.subfilters.map((s) => s.key));
  for (const town of TOWNS) {
    const own = PLACES.filter((place) => townForPoint(TOWNS, Number(place.longitude), Number(place.latitude)) === town
      && HISTORY_KEYS.includes(RULES.placeLabelFilterKey(place)));
    const button = countButtons(PAGES.get(town.slug)).find((b) => b.label === "History and plaques");
    assert.equal(button ? button.count : 0, own.length, `${town.slug}: History and plaques`);
  }
  // A plaque that is also a pub-like place appears under one chip only: a place with two filter keys is
  // never counted twice because the count goes by the one chip placeLabelFilterKey picks.
  const grouped = placesByTown(TOWNS, PLACES, (place) => RULES.placeLabelFilterKey(place));
  const seen = new Set();
  for (const byKey of Object.values(grouped)) {
    for (const list of Object.values(byKey)) for (const place of list) { assert.ok(!seen.has(place), "a place is in one list only"); seen.add(place); }
  }
});

test("a town's counts never exceed what the whole map has for that category", () => {
  const inventory = buildInventory(ROOT);
  const mapCount = Object.fromEntries(inventory.groups.flatMap((group) => group.subfilters.map((s) => [s.key, s.count])));
  for (const category of townCategories(RULES)) {
    const total = [...PAGES.values()].reduce((sum, html) => {
      const button = countButtons(html).find((b) => b.label === category.label);
      return sum + (button ? button.count : 0);
    }, 0);
    const wholeMap = category.filterKeys.reduce((sum, key) => sum + (mapCount[key] || 0), 0);
    assert.ok(total > 0 && total <= wholeMap, `${category.label}: towns together ${total}, whole map ${wholeMap}`);
  }
});

test("count buttons use the slug scheme of the /nearby/<slug>/ pages", () => {
  const nearbySlugs = new Set(collectPages(RULES, buildInventory(ROOT)).map((page) => page.slug));
  for (const category of townCategories(RULES)) {
    assert.ok(nearbySlugs.has(category.slug), `${category.slug} is also a /nearby/ page`);
  }
  assert.equal(townCategoryPath("loughton", townCategories(RULES)[0]), "/towns/loughton/pubs/");
  // One scheme, shared rather than copied: a category key with an underscore gets the same slug on both.
  assert.equal(slugFor("national_rail"), "national-rail");
  assert.equal(nearbySlugFor, slugFor);
  const custom = townCategories(RULES, [{ kind: "subfilter", key: "film_tv", label: "Film", noun: "film" }])[0];
  assert.equal(townCategoryPath("epping", custom), "/towns/epping/film-tv/");
  for (const [slug, html] of PAGES) {
    for (const button of countButtons(html)) assert.match(button.href, new RegExp(`^/towns/${slug}/[a-z0-9-]+/$`));
  }
});

test("a count button's category is defined once and every definition resolves to a real filter", () => {
  assert.ok(TOWN_CATEGORY_DEFS.length >= 4);
  assert.throws(() => townCategories(RULES, [{ kind: "subfilter", key: "no_such_filter", label: "X", noun: "x" }]), /no_such_filter/);
  assert.throws(() => townCategories(RULES, [{ kind: "group", key: "no_such_group", label: "X", noun: "x" }]), /no_such_group/);
});

test("no town page mentions coins, points, badges or rewards, or asks for the visitor's location", () => {
  for (const [slug, html] of PAGES) {
    const text = visibleText(html);
    assert.ok(!/\b(coins?|points?|badges?|leaderboard|rewards?)\b/i.test(text), `${slug} mentions the app's rewards`);
    assert.ok(!/geolocation|getCurrentPosition|navigator\./.test(html), `${slug} touches the browser's location`);
    assert.ok(!/(use|enable|share|allow)[^.]{0,20}your location|find me/i.test(text), `${slug} asks for the visitor's location`);
  }
});

test("a town page runs no script and requests nothing from another origin", () => {
  for (const [slug, html] of PAGES) {
    const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => attr(m[0], "type"));
    assert.deepEqual(scripts, ["application/ld+json"], `${slug}: the only script is the structured data`);
    for (const tag of html.match(/<(?:img|link|iframe|source|video|audio|script)\b[^>]*>/g) || []) {
      for (const name of ["src", "srcset", "href"]) {
        const value = attr(tag, name);
        if (value && !tag.startsWith("<link rel=\"canonical\"")) assert.ok(!/^(?:https?:)?\/\//.test(value) || tag.startsWith("<meta"), `${slug}: ${tag} loads from another origin`);
      }
    }
    assert.ok(!/@import|url\(\s*["']?https?:/.test(html), `${slug}: no external CSS`);
    assert.ok(!/<link\b[^>]*rel="stylesheet"/.test(html), `${slug}: CSS is inline`);
  }
});

test("a walk's coins never reach a town page, whatever the walk data holds", () => {
  const walks = loadWalks(ROOT);
  assert.ok(walks.some((walk) => walk.coins && walk.coins.completion > 0), "the walk data carries coins to leak");
  const html = renderWith("loughton", (town, context) => ({
    town,
    context: { ...context, walks: context.walks.map((walk) => ({ ...walk, note: walk.note })) },
  }));
  assert.ok(!/coin/i.test(html));
  for (const { context } of CONTEXTS) for (const walk of context.walks) assert.ok(!JSON.stringify(walk).includes("coins"), "the page is built from publicWalk()");
});

test("Walks starting here shows each walk that starts in the town, with its stops, length and time", () => {
  const walks = loadWalks(ROOT);
  for (const town of TOWNS) {
    const html = PAGES.get(town.slug);
    const section = sectionOf(html, "walksHeading");
    const mine = walks.filter((walk) => walk.town === town.slug);
    if (!mine.length) { assert.equal(section, "", `${town.slug}: no walks, no section`); continue; }
    assert.ok(section.includes("Every walk is also a quest you can complete in the app."));
    assert.ok(!/No coins on public pages/.test(html), "the internal note is not copy");
    const titles = [...section.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1].replace(/&#39;/g, "'"));
    assert.deepEqual(titles, mine.map((walk) => walk.title), `${town.slug}: the walks that start here, in file order`);
    for (const walk of mine) {
      const text = visibleText(section);
      assert.ok(text.includes(`${walk.stops.length} stops · ${walk.km.toFixed(1)} km · ${formatWalkTime(walk.km)}`), `${walk.id}: summary line`);
      for (const stop of walk.stops) assert.ok(text.includes(stop.name.replace(/&/g, "&")), `${walk.id}: stop ${stop.name} is listed`);
    }
  }
});

test("a tradition or approximate stop is always labelled as one, never shown as plain fact", () => {
  const walks = loadWalks(ROOT);
  let labelled = 0;
  for (const walk of walks) {
    const section = visibleText(sectionOf(PAGES.get(walk.town), "walksHeading"));
    for (const stop of walk.stops) {
      const label = stop.kind === "tradition" ? TRADITION_LABEL : stop.locationNote;
      if (!label) continue;
      labelled += 1;
      const pattern = new RegExp(`${stop.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`);
      assert.match(section, pattern, `${walk.id}: ${stop.name} carries "${label}"`);
    }
  }
  assert.ok(labelled >= 10, "the walk data has tradition and approximate stops to check");
  // The Boudica walk's own note says the link is legend.
  assert.match(visibleText(PAGES.get("loughton")), /link to Boudica is a legend/);
});

test("the approximate-boundary note is on exactly the towns whose border is approximate", () => {
  for (const town of TOWNS) {
    const html = PAGES.get(town.slug);
    const has = visibleText(html).includes("Approximate boundary");
    assert.equal(has, town.borderQuality === "approximate", `${town.slug} (${town.borderQuality})`);
  }
  assert.ok(TOWNS.some((t) => t.borderQuality === "approximate") && TOWNS.some((t) => t.borderQuality === "osm_polygon"));
  // The note follows the data: flip a real town and the note follows.
  const flipped = renderWith("loughton", (town, context) => ({ town: { ...town, borderQuality: "approximate" }, context }));
  assert.ok(visibleText(flipped).includes("Approximate boundary"));
});

test("a town's map is a labelled image naming the town, with its border, under the size budget", () => {
  for (const [slug, html] of PAGES) {
    const town = TOWNS.find((t) => t.slug === slug);
    const svg = html.match(/<svg id="townMap"[\s\S]*?<\/svg>/)[0];
    assert.match(svg, /role="img"/);
    assert.match(svg, new RegExp(`<title id="townMapTitle">Map of ${town.name}`));
    assert.ok(Buffer.byteLength(svg) < MAP_SVG_BUDGET_BYTES, `${slug}: map is ${Buffer.byteLength(svg)} bytes`);
    assert.ok(Buffer.byteLength(html) < 150 * 1024, `${slug}: page is ${Buffer.byteLength(html)} bytes`);
    assert.match(svg, /stroke="#806100" stroke-width="11"/, `${slug}: the border is drawn thick`);
    assert.match(svg, /fill-rule="evenodd"/, `${slug}: the outside is dimmed`);
  }
});

test("the map view frames the whole border with room around it", () => {
  const layers = loadMapLayers(ROOT);
  for (const town of TOWNS) {
    const view = makeView(town.bounds);
    const points = town.border.map(view.project);
    for (const [x, y] of points) {
      assert.ok(x > 0 && x < view.width && y > 0 && y < view.height, `${town.slug}: border point inside the map`);
    }
    const xs = points.map((p) => p[0]); const ys = points.map((p) => p[1]);
    assert.ok(Math.min(...xs) > view.width * 0.05 && Math.max(...xs) < view.width * 0.95, `${town.slug}: horizontal margin`);
    assert.ok(Math.min(...ys) > view.height * 0.05 && Math.max(...ys) < view.height * 0.95, `${town.slug}: vertical margin`);
  }
  // A budget too small for any detail level still produces a map (the coarsest), never nothing.
  const tiny = townMapSvg(TOWNS[0], layers, { description: "x", budget: 10 });
  assert.match(tiny, /<svg/);
});

test("map clipping and simplification keep what is inside the view and drop what is not", () => {
  assert.deepEqual(clipLine([[-10, 5], [-1, 5]], 100, 100), [], "a line wholly outside is dropped");
  const crossing = clipLine([[-10, 5], [50, 5], [50, 200]], 100, 100);
  assert.deepEqual(crossing, [[[0, 5], [50, 5], [50, 100]]], "a line crossing the edge is cut at it");
  const reenter = clipLine([[10, 10], [150, 10], [150, 50], [10, 50]], 100, 100);
  assert.equal(reenter.length, 2, "a line that leaves and returns is two pieces");
  const ring = clipRing([[-50, -50], [150, -50], [150, 150], [-50, 150]], 100, 100);
  assert.equal(ring.length, 4);
  assert.ok(ring.every(([x, y]) => x >= 0 && x <= 100 && y >= 0 && y <= 100), "a ring larger than the view is cut to it");
  const line = [[0, 0], [10, 0.2], [20, 0], [30, 5], [40, 0]];
  const simple = simplify(line, 1);
  assert.deepEqual(simple[0], line[0]);
  assert.deepEqual(simple[simple.length - 1], line[line.length - 1]);
  assert.ok(simple.some(([x]) => x === 30), "a real bend is kept");
  assert.ok(!simple.some(([x]) => x === 10), "a wobble under the tolerance is dropped");
});

test("getting there lists only places in the map data, with the kind of place the data gives them", () => {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8")).features;
  const byId = new Map([...read("data/local-landmarks-transport.geojson"), ...read("data/local-landmarks-facilities.geojson")]
    .map((feature) => [feature.properties.id, feature.properties]));
  let checked = 0;
  for (const { town, context } of CONTEXTS) {
    const { stations, bus, parking, taxis, bicycle } = context.transport;
    const html = PAGES.get(town.slug);
    const check = (items, categories, what) => {
      for (const item of items) {
        const source = byId.get(item.id);
        assert.ok(source, `${town.slug} ${what} "${item.name}" (${item.id}) is in the data`);
        assert.ok(categories.includes(source.category), `${town.slug} ${what} "${item.name}" is a ${source.category} in the data`);
        if (source.name) assert.equal(item.name, source.name, `${town.slug}: ${what} keeps the data's name`);
        assert.ok(visibleText(html).includes(item.name.replace(/&/g, "&")), `${town.slug}: ${item.name} is on the page`);
        checked += 1;
      }
    };
    check(stations, ["station", "train_station"], "station");
    check(bus, ["bus_stop", "bus_station"], "bus stop");
    check(parking, ["parking"], "parking");
    check(taxis, ["taxi"], "taxi");
    check(bicycle, ["bicycle_parking"], "bicycle parking");
    for (const item of [...bus, ...parking, ...taxis, ...bicycle]) assert.ok(item.metres <= RADIUS_METRES.station, `${town.slug}: ${item.name} is near`);
    for (const stop of bus) assert.ok(stop.metres <= RADIUS_METRES.bus);
  }
  assert.ok(checked > 60, `checked ${checked} listed places against the data`);
});

test("getting there never invents a line, a route number or a place the data lacks", () => {
  for (const [slug, html] of PAGES) {
    const text = visibleText(html);
    assert.ok(!/\b(Central|Victoria|Jubilee|Northern|District|Piccadilly|Elizabeth|Weaver|Lioness|Suffragette|Windrush|Mildmay|Liberty|Overground) line\b/i.test(text), `${slug} names a line the data does not carry`);
    assert.ok(!/route numbers|TfL/i.test(text), `${slug} has no placeholder about bus routes`);
    assert.ok(!/\bservices? (?:run|every)\b|\bevery \d+ minutes/i.test(text), `${slug} makes no timetable claim`);
  }
  const loughton = CONTEXTS.find(({ town }) => town.slug === "loughton").context.transport;
  assert.deepEqual(loughton.stations.map((s) => s.kind), ["Underground station", "Underground station"]);
});

test("a getting-there block with nothing in the data is left out, not filled in", () => {
  const town = TOWNS.find((t) => t.slug === "loughton");
  const none = gettingThere(town, [], RULES);
  assert.deepEqual([none.stations, none.bus, none.parking, none.taxis, none.bicycle], [[], [], [], [], []]);
  const html = renderWith("loughton", (t, context) => ({ town: t, context: { ...context, transport: none } }));
  assert.ok(!html.includes("Getting there") && !html.includes("Bus stops"), "no data, no section");
  // Take one block's source away and only that block disappears.
  const withoutTaxis = gettingThere(town, PLACES.filter((place) => place.category !== "taxi"), RULES);
  assert.equal(withoutTaxis.taxis.length, 0);
  assert.ok(withoutTaxis.bus.length > 0);
  const page = renderWith("loughton", (t, context) => ({ town: t, context: { ...context, transport: withoutTaxis } }));
  assert.ok(!/Taxi/.test(visibleText(page)));
  assert.match(visibleText(page), /Bus stops near the station/);
});

test("distances are measured from the station, or the town centre where the town has none, never the visitor", () => {
  const loughton = CONTEXTS.find(({ town }) => town.slug === "loughton");
  assert.equal(loughton.context.transport.origin.kind, "station");
  assert.match(PAGES.get("loughton"), /straight line from Loughton station/);
  const highBeach = CONTEXTS.find(({ town }) => town.slug === "high-beach");
  assert.equal(highBeach.context.transport.origin.kind, "centre");
  assert.equal(highBeach.context.transport.stations[0].inTown, false, "the nearest station is outside a town that has none");
  assert.match(visibleText(PAGES.get("high-beach")), /from the centre of High Beach/);
  for (const text of [...PAGES.values()].map(visibleText)) assert.ok(!/from you\b(?!\.)|near you|your (?:location|position)/i.test(text.replace(/not from you\./, "")));
});

test("the story block is left out while a town has no sourced story, and collapses to two lines with Read more when it has", () => {
  for (const [slug, html] of PAGES) assert.ok(!/The story of/.test(html), `${slug} has no story to show`);
  const story = { text: "A sourced paragraph about the town that is long enough to need collapsing.", sources: [{ label: "A source", url: "https://example.org/source" }] };
  const html = renderWith("loughton", (town, context) => ({ town: { ...town, story }, context }));
  assert.match(html, /<details class="story-details"><summary>/);
  assert.ok(!/<details class="story-details" open/.test(html), "collapsed by default");
  assert.match(visibleText(html), /The story of Loughton A sourced paragraph.*Read more/);
  assert.ok(html.includes('href="https://example.org/source"'), "the source is linked");
  assert.match(html, /line-clamp: 2/);
});

test("every town page has its own title, description and canonical, one h1 and is indexable", () => {
  const titles = new Set(); const descriptions = new Set(); const canonicals = new Set();
  for (const [slug, html] of PAGES) {
    const town = TOWNS.find((t) => t.slug === slug);
    const title = /<title>([^<]+)<\/title>/.exec(html)[1];
    const description = /<meta name="description" content="([^"]+)"/.exec(html)[1];
    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)[1];
    assert.equal(canonical, `https://www.eppingforestfinds.uk/towns/${slug}/`);
    assert.ok(title.includes(town.name) && title.endsWith("Epping Forest Finds"));
    assert.ok(description.includes(town.name));
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${slug}: one h1`);
    assert.equal(visibleText(/<h1>([\s\S]*?)<\/h1>/.exec(html)[0]), town.name.replace(/&/g, "&"));
    assert.ok(!/noindex/i.test(html), `${slug} is indexable`);
    assert.ok(html.includes('<html lang="en-GB">'));
    assert.ok(html.includes(`<meta property="og:url" content="${canonical}">`));
    JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
    titles.add(title); descriptions.add(description); canonicals.add(canonical);
  }
  assert.equal(titles.size, PAGES.size);
  assert.equal(descriptions.size, PAGES.size);
  assert.equal(canonicals.size, PAGES.size);
});

test("the description's figures are the page's own counts", () => {
  for (const [slug, html] of PAGES) {
    const description = /<meta name="description" content="([^"]+)"/.exec(html)[1];
    for (const button of countButtons(html)) {
      const noun = townCategories(RULES).find((c) => c.label === button.label).noun;
      assert.ok(description.includes(`${button.count} ${noun}`), `${slug}: description says ${button.count} ${noun}`);
    }
  }
});

test("the page is headed by the town's icon and name, and ordered map, story, nearby, walks, getting there, app link", () => {
  for (const [slug, html] of PAGES) {
    const town = TOWNS.find((t) => t.slug === slug);
    assert.ok(html.includes(`<div class="town-head"><img class="town-icon" src="/${RULES.ICON_PATHS[town.icon]}"`), `${slug}: icon beside the name`);
    const order = ['<h1>', 'id="townMap"', "Nearby in ", 'id="walksHeading"', 'id="gettingHeading"', "Open in the app"]
      .map((marker) => [marker, html.indexOf(marker)]).filter(([, at]) => at !== -1);
    assert.deepEqual(order.map(([, at]) => at), order.map(([, at]) => at).sort((a, b) => a - b), `${slug}: sections in the brief's order`);
  }
  // Loughton has every section.
  const loughton = PAGES.get("loughton");
  for (const marker of ["Nearby in Loughton", "Walks starting here", "Getting there"]) assert.ok(loughton.includes(marker));
});

test("Open the map, Open this area and Open in the app all lead to the app framed on the town", () => {
  for (const [slug, html] of PAGES) {
    const target = appTownUrl(slug);
    assert.equal(target, `/nearby?town=${slug}`);
    const labelled = [...html.matchAll(/<a\b([^>]*)>(Open the map|Open this area in the app →|Open in the app)<\/a>/g)];
    assert.deepEqual(labelled.map((m) => m[2]), ["Open the map", "Open this area in the app →", "Open in the app"]);
    for (const m of labelled) assert.equal(attr(`<a${m[1]}>`, "href"), target);
  }
});

test("every link on a town page goes somewhere that exists or will exist", () => {
  for (const [slug, html] of PAGES) {
    const generatedElsewhere = new Set(["/", "/terms.html"]);
    for (const href of hrefs(html)) {
      if (href.startsWith("#")) { assert.ok(html.includes(`id="${href.slice(1)}"`), `${slug}: ${href} has a target`); continue; }
      if (/^https:\/\//.test(href) || /^https:\/\/www\.eppingforestfinds\.uk/.test(href)) continue;
      if (generatedElsewhere.has(href)) { if (href !== "/") assert.ok(fs.existsSync(path.join(ROOT, href.slice(1))), `${href} exists`); continue; }
      if (href === appTownUrl(slug)) continue;
      const category = /^\/towns\/([a-z0-9-]+)\/([a-z0-9-]+)\/$/.exec(href);
      assert.ok(category, `${slug}: unexpected link ${href}`);
      assert.equal(category[1], slug);
      assert.ok(townCategories(RULES).some((c) => c.slug === category[2]), `${href} is a defined town category`);
    }
    for (const src of [...html.matchAll(/<img\b[^>]*>/g)].map((m) => attr(m[0], "src"))) {
      assert.ok(fs.existsSync(path.join(ROOT, src.slice(1))), `${slug}: image ${src} exists`);
    }
  }
});

test("PENDING next stage: every count button's /towns/<town>/<category>/ page", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "town-pages-pending-"));
  fs.symlinkSync(path.join(ROOT, "data"), path.join(dir, "data"));
  generate(dir);
  const generated = new Set(listTownPagePaths(dir));
  for (const { town, context } of CONTEXTS) {
    assert.ok(generated.has(townPagePath(town.slug)), `${town.slug}: its own page is generated`);
    for (const { href } of context.links) {
      // The category generator must write these files, and must flip CATEGORY_PAGES_GENERATED to prove it.
      assert.equal(generated.has(href), CATEGORY_PAGES_GENERATED, `${href}: category pages are ${CATEGORY_PAGES_GENERATED ? "" : "not yet "}generated`);
    }
  }
});

test("generate() writes towns/<slug>/index.html and the sitemap lists the pages found on disk", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "town-pages-site-"));
  fs.symlinkSync(path.join(ROOT, "data"), path.join(dir, "data"));
  fs.writeFileSync(path.join(dir, "index.html"), "<html></html>");
  fs.mkdirSync(path.join(dir, "reports"));
  const written = generate(dir);
  assert.deepEqual(written.sort(), [...V1_TOWN_SLUGS].sort());
  for (const slug of V1_TOWN_SLUGS) {
    assert.equal(fs.readFileSync(path.join(dir, "towns", slug, "index.html"), "utf8"), PAGES.get(slug), `${slug}: the file is the rendered page`);
  }
  const locs = collectUrls(dir).map((url) => url.loc);
  for (const slug of V1_TOWN_SLUGS) assert.ok(locs.includes(`/towns/${slug}/`), `${slug} is in the sitemap`);
  assert.equal(new Set(locs).size, locs.length, "no URL twice");
  // A category page appears in the sitemap exactly when its file exists.
  assert.ok(!locs.includes("/towns/loughton/pubs/"));
  fs.mkdirSync(path.join(dir, "towns", "loughton", "pubs"));
  fs.writeFileSync(path.join(dir, "towns", "loughton", "pubs", "index.html"), "<html></html>");
  fs.mkdirSync(path.join(dir, "towns", "loughton", "empty"));
  const after = collectUrls(dir).map((url) => url.loc);
  assert.ok(after.includes("/towns/loughton/pubs/"));
  assert.ok(!after.includes("/towns/loughton/empty/"), "a folder with no page is not listed");
  // No town page in the sitemap when none was generated.
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), "town-pages-bare-"));
  fs.writeFileSync(path.join(bare, "index.html"), "<html></html>");
  fs.mkdirSync(path.join(bare, "reports"));
  assert.ok(!collectUrls(bare).some((url) => url.loc.startsWith("/towns/")));
});

test("the alpha gate does not guard town pages", () => {
  const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
  const gated = [...toml.matchAll(/\[\[edge_functions\]\]\s*function = "alpha-gate"\s*path = "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(gated.length >= 6 && gated.includes("/nearby"), "the gate's paths were found");
  for (const route of ["/towns/loughton/", "/towns/loughton", "/towns/loughton/pubs/"]) {
    const hit = gated.filter((pattern) => pattern === route || (pattern.endsWith("/*") && route.startsWith(pattern.slice(0, -1))));
    assert.deepEqual(hit, [], `${route} must stay public and indexable`);
  }
});

test("formatting helpers read the way the page shows them", () => {
  assert.equal(formatMetres(84.4), "84 m");
  assert.equal(formatMetres(1234), "1.2 km");
  assert.equal(formatWalkTime(0.5), "about 6 min");
  assert.match(formatWalkTime(6), /^about 1 hr 12 min$/);
  assert.equal(formatWalkTime(5), "about 1 hr");
});
