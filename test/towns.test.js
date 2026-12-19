"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  V1_TOWN_SLUGS,
  pointInTown,
  townForPoint,
  validateTowns,
  loadTowns,
  placesByTown,
  countTownPlaces,
  loadTownPlaces,
} = require("../scripts/lib/towns.js");
const { buildInventory, loadAppRules, loadPlaces } = require("../scripts/report/map-inventory.js");

const ROOT = path.join(__dirname, "..");
const RULES = loadAppRules();

// An octagon around (0.05, 51.65), 0.02 degrees across, closed.
function octagon(lon, lat, r = 0.01) {
  const k = r * 0.4142;
  const ring = [
    [lon - k, lat - r], [lon + k, lat - r], [lon + r, lat - k], [lon + r, lat + k],
    [lon + k, lat + r], [lon - k, lat + r], [lon - r, lat + k], [lon - r, lat - k],
  ];
  return [...ring, ring[0]];
}

function townFixture(slug, lon, lat, r = 0.01) {
  const border = octagon(lon, lat, r);
  return {
    slug,
    name: slug,
    tagline: "A short tagline",
    centre: { lat, lon },
    bounds: [lon - r, lat - r, lon + r, lat + r],
    border,
    borderQuality: "approximate",
    parish: true,
    icon: null,
    signpost: null,
    story: null,
    neighbours: [],
  };
}

const fixtureDoc = () => ({
  version: 1,
  towns: [townFixture("loughton", 0.05, 51.65), townFixture("epping", 0.11, 51.7)],
});

function mutated(change) {
  const doc = fixtureDoc();
  change(doc.towns[0], doc);
  return doc;
}

test("a well-formed towns document validates", () => {
  assert.doesNotThrow(() => validateTowns(fixtureDoc()));
});

test("towns validation rejects each kind of bad input", () => {
  const cases = {
    "an unknown slug": [(t) => { t.slug = "narnia"; }, /unknown slug/],
    "a malformed slug": [(t) => { t.slug = "Loughton Town"; }, /slug must be/],
    "a duplicate slug": [(t, doc) => { doc.towns[1].slug = t.slug; }, /duplicate slug/],
    "a missing name": [(t) => { t.name = ""; }, /name is required/],
    "a ring that is not closed": [(t) => { t.border = t.border.slice(0, -1); }, /not closed/],
    "a ring with too few vertices": [(t) => { t.border = [t.border[0], t.border[2], t.border[4], t.border[0]]; }, /at least 8 vertices/],
    "a vertex that is not a [lon, lat] pair": [(t) => { t.border[2] = ["x", 51.65]; }, /ring of \[lon, lat\]/],
    "a centre outside the bounds": [(t) => { t.centre = { lat: 51.9, lon: t.centre.lon }; }, /centre is outside bounds/],
    "a centre inside the bounds but outside the border": [(t) => {
      t.centre = { lat: t.bounds[1] + 0.0001, lon: t.bounds[0] + 0.0001 };
    }, /centre is outside the border/],
    "bounds the wrong way round": [(t) => { t.bounds = [t.bounds[2], t.bounds[1], t.bounds[0], t.bounds[3]]; }, /west < east/],
    "a border vertex outside the bounds": [(t) => { t.bounds = [t.bounds[0] + 0.005, ...t.bounds.slice(1)]; }, /outside bounds/],
    "a real polygon with no ODbL attribution": [(t) => { t.borderQuality = "osm_polygon"; t.borderSource = "somewhere"; }, /borderSource must name ODbL/],
    "a real polygon with no source at all": [(t) => { t.borderQuality = "osm_polygon"; delete t.borderSource; }, /borderSource must name ODbL/],
    "an unknown border quality": [(t) => { t.borderQuality = "guess"; }, /borderQuality/],
    "a parish flag that is not a boolean": [(t) => { t.parish = "yes"; }, /parish must be/],
    "an icon with no file behind it": [(t) => { t.icon = "no-such-icon"; }, /icon "no-such-icon" has no icon file/],
    "a signpost with no file behind it": [(t) => { t.signpost = "no-such-icon"; }, /signpost "no-such-icon" has no icon file/],
    "a story with no sources": [(t) => { t.story = { text: "Something happened here.", sources: [] }; }, /at least one source/],
    "a story source without an https link": [(t) => {
      t.story = { text: "Something happened here.", sources: [{ label: "A book", url: "http://example.org" }] };
    }, /https url/],
    "a story with no text": [(t) => { t.story = { text: " ", sources: [{ label: "A book", url: "https://example.org" }] }; }, /story must be null or have text/],
  };
  for (const [what, [change, message]] of Object.entries(cases)) {
    assert.throws(
      () => validateTowns(mutated(change), { iconExists: () => false }),
      message,
      `${what} must be rejected`
    );
  }
  assert.throws(() => validateTowns({ version: 2, towns: fixtureDoc().towns }), /version/);
  assert.throws(() => validateTowns({ version: 1, towns: [] }), /towns/);
});

test("a sourced story and a registered icon are accepted", () => {
  const doc = mutated((t) => {
    t.icon = "beer";
    t.story = { text: "Something happened here.", sources: [{ label: "A book", url: "https://example.org/book" }] };
  });
  assert.doesNotThrow(() => validateTowns(doc, { iconExists: (name) => name === "beer" }));
});

test("a royal fact needs a sentence and a monarch; its portrait icon must exist", () => {
  const good = { fact: "Something happened in a reign.", monarch: "William I", icon: "beer" };
  assert.doesNotThrow(() => validateTowns(mutated((t) => { t.royal = good; }), { iconExists: (name) => name === "beer" }));
  assert.doesNotThrow(() => validateTowns(mutated((t) => { t.royal = { ...good, icon: null }; })));
  assert.throws(() => validateTowns(mutated((t) => { t.royal = { ...good, fact: " " }; })), /royal must have a fact/);
  assert.throws(() => validateTowns(mutated((t) => { t.royal = { ...good, monarch: "" }; })), /name the monarch/);
  assert.doesNotThrow(() => validateTowns(mutated((t) => { t.royal = { ...good, fact: "Mentioned in a charter of 1062.", figure: "1062" }; })));
  assert.throws(() => validateTowns(mutated((t) => { t.royal = { ...good, figure: "1062" }; })), /royal figure must appear in the fact/);
  assert.throws(() => validateTowns(mutated((t) => { t.royal = { ...good, figure: " " }; })), /royal figure must be a non-empty string/);
  assert.throws(() => validateTowns(mutated((t) => { t.royal = { ...good, figure: 1062 }; })), /royal figure must be a non-empty string/);
  assert.throws(() => validateTowns(mutated((t) => { t.royal = { ...good, icon: "nope" }; }), { iconExists: () => false }), /royal icon/);
});

test("loadTowns rejects an icon that is set but has no file, and accepts one that has", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "towns-"));
  try {
    fs.mkdirSync(path.join(root, "data", "icons"), { recursive: true });
    const write = (icon) => {
      const doc = fixtureDoc();
      doc.towns[0].icon = icon;
      fs.writeFileSync(path.join(root, "data", "towns.json"), JSON.stringify(doc));
    };
    write("beer");
    assert.throws(() => loadTowns(root), /no icon file/, "registered icon, file missing from this root");
    fs.copyFileSync(path.join(ROOT, "data/icons/beer.png"), path.join(root, "data/icons/beer.png"));
    assert.equal(loadTowns(root)[0].icon, "beer");
    write("not-in-the-registry");
    assert.throws(() => loadTowns(root), /no icon file/, "an icon name the registry does not know");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("pointInTown follows the border, not just the bounding box", () => {
  const town = townFixture("loughton", 0.05, 51.65);
  assert.equal(pointInTown(town, 0.05, 51.65), true, "the middle");
  assert.equal(pointInTown(town, 0.0599, 51.6599), false, "inside the bounds but past the chamfered corner");
  assert.equal(pointInTown(town, 0.07, 51.65), false, "outside the bounds");
  assert.equal(pointInTown(town, NaN, 51.65), false, "no coordinates");
});

test("when borders overlap, the first town in file order wins", () => {
  const first = townFixture("loughton", 0.05, 51.65);
  const second = townFixture("high-beach", 0.055, 51.65);
  const both = [first, second];
  assert.equal(townForPoint(both, 0.052, 51.65).slug, "loughton", "in both: first wins");
  assert.equal(townForPoint([second, first], 0.052, 51.65).slug, "high-beach", "reversing the file reverses the winner");
  assert.equal(townForPoint(both, 0.062, 51.65).slug, "high-beach", "only in the second");
  assert.equal(townForPoint(both, 0.2, 51.65), null, "in neither");
});

test("data/towns.json holds the nine v1 towns in precedence order", () => {
  const towns = loadTowns(ROOT);
  assert.deepEqual(towns.map((t) => t.slug), V1_TOWN_SLUGS);
  assert.deepEqual(V1_TOWN_SLUGS, [
    "loughton", "epping", "buckhurst-hill", "theydon-bois", "chingford",
    "woodford", "wanstead", "leytonstone", "high-beach",
  ]);
  const highBeach = towns.find((t) => t.slug === "high-beach");
  assert.equal(highBeach.parish, false);
  assert.equal(highBeach.border.length - 1, 32, "a 32-vertex circle");
  for (const town of towns) {
    if (town.slug !== "high-beach") assert.equal(town.parish, true, `${town.slug} is a parish`);
  }
  const real = towns.filter((t) => t.borderQuality === "osm_polygon").map((t) => t.slug);
  assert.deepEqual(real, ["loughton", "epping", "buckhurst-hill", "theydon-bois"]);
});

test("every town centre falls in its own town, and the real borders do not overlap each other", () => {
  const towns = loadTowns(ROOT);
  for (const town of towns) {
    assert.equal(townForPoint(towns, town.centre.lon, town.centre.lat).slug, town.slug, `${town.slug} centre`);
  }
  // Real polygons are the authority: none may claim ground another real polygon owns, or file order
  // would be silently deciding which of two official borders is right.
  const real = towns.filter((t) => t.borderQuality === "osm_polygon");
  let overlapping = 0;
  for (let lon = 0.02; lon < 0.14; lon += 0.0007) {
    for (let lat = 51.62; lat < 51.72; lat += 0.0005) {
      if (real.filter((t) => pointInTown(t, lon, lat)).length > 1) overlapping++;
    }
  }
  assert.equal(overlapping, 0, "sampled points inside two real borders");
});

test("every real parish centre is within a kilometre of a station, and Chingford's is near its own", () => {
  const rules = RULES;
  const stations = loadPlaces(rules, ROOT).filter((place) => place.category === "station");
  assert.ok(stations.length > 20);
  for (const town of loadTowns(ROOT).filter((t) => t.parish)) {
    const nearest = Math.min(...stations.map((s) => rules.distanceMetres(town.centre.lat, town.centre.lon, s.latitude, s.longitude)));
    assert.ok(nearest <= 1000, `${town.slug}: nearest station is ${Math.round(nearest)} m from its centre`);
  }
  const chingford = loadTowns(ROOT).find((t) => t.slug === "chingford");
  const own = stations.find((s) => s.name === "Chingford");
  assert.ok(rules.distanceMetres(chingford.centre.lat, chingford.centre.lon, own.latitude, own.longitude) < 300);
});

test("only a real polygon claims OpenStreetMap, and approximate shapes claim no source they do not have", () => {
  for (const town of loadTowns(ROOT)) {
    if (town.borderQuality === "osm_polygon") assert.match(town.borderSource, /ODbL/, `${town.slug}: attribution`);
    else assert.ok(!/ODbL|OpenStreetMap|ONS|Ordnance/i.test(town.borderSource), `${town.slug}: no invented source`);
  }
});

test("the Loughton station is in Loughton and an Epping High Street point is not", () => {
  const towns = loadTowns(ROOT);
  assert.equal(townForPoint(towns, 0.0553234, 51.6412266).slug, "loughton");
  assert.equal(townForPoint(towns, 0.1111, 51.6993).slug, "epping");
  assert.equal(townForPoint(towns, -0.5, 51.0), null, "far outside every town");
});

test("counts are keyed by filter chip and only list categories the town has places for", () => {
  const { towns, counts, grouped } = loadTownPlaces(ROOT);
  const chipKeys = new Set(RULES.FILTER_GROUPS.flatMap((group) => group.subfilters.map((sub) => sub.key)));
  for (const town of towns) {
    for (const [key, count] of Object.entries(counts[town.slug])) {
      assert.ok(count > 0, `${town.slug} lists ${key} with no places`);
      assert.ok(chipKeys.has(key), `${key} is a filter chip`);
      assert.equal(grouped[town.slug][key].length, count, "the count is the length of the list the page links to");
    }
  }
  // A category with no places in a town is absent, not zero.
  assert.ok(!("shops" in counts["high-beach"]), "High Beach has no shops");
  assert.ok(!("events" in counts.loughton));

  const loughton = counts.loughton;
  for (const key of ["pubs", "cafes", "restaurants"]) assert.ok(loughton[key] > 0, `Loughton has ${key}`);
  assert.deepEqual(
    Object.keys(loughton).filter((key) => !(loughton[key] > 0)),
    [],
    "Loughton lists only categories that have places"
  );
});

test("every v1 town has at least one place", () => {
  // A town page with nothing to show would be an empty page; the borders are drawn so none is.
  const { towns, counts } = loadTownPlaces(ROOT);
  for (const town of towns) {
    const total = Object.values(counts[town.slug]).reduce((sum, n) => sum + n, 0);
    assert.ok(total > 0, `${town.slug} has no places`);
  }
});

test("town counts equal the map inventory's classification", () => {
  // One town that covers the whole map must reproduce every place-based number the inventory reports.
  const everywhere = {
    ...townFixture("loughton", 0.05, 51.65, 1),
  };
  const places = loadPlaces(RULES, ROOT);
  const counts = countTownPlaces(placesByTown([everywhere], places, (place) => RULES.placeLabelFilterKey(place))).loughton;

  const inventory = buildInventory(ROOT);
  const datasetKeys = new Set(["trees", "ponds_streams", "cows"]);
  let compared = 0;
  for (const group of inventory.groups) {
    for (const sub of group.subfilters) {
      if (datasetKeys.has(sub.key)) continue;
      assert.equal(counts[sub.key] || 0, sub.count, `${sub.key}`);
      compared++;
    }
  }
  assert.ok(compared >= 10, "compared the place-based chips");
});

test("a real town's counts add up to the places inside its border", () => {
  const { towns, grouped } = loadTownPlaces(ROOT);
  const places = loadPlaces(RULES, ROOT);
  for (const town of towns) {
    const listed = Object.values(grouped[town.slug]).reduce((sum, list) => sum + list.length, 0);
    const inside = places.filter((place) => RULES.placeLabelFilterKey(place)
      && townForPoint(towns, place.longitude, place.latitude)?.slug === town.slug).length;
    assert.equal(listed, inside, town.slug);
  }
});

test("every v1 town has a landmark icon and a text-free signpost, a signpost registered as a 256x256 RGBA PNG", () => {
  const towns = loadTowns(ROOT);
  const paths = RULES.ICON_PATHS;
  assert.equal(towns.length, V1_TOWN_SLUGS.length);
  for (const town of towns) {
    assert.equal(town.icon, `town-${town.slug}`, `${town.slug} landmark icon`);
    assert.equal(town.signpost, `town-${town.slug}-sign`, `${town.slug} signpost`);
    for (const name of [town.icon, town.signpost]) {
      assert.ok(paths[name], `${name} is in the icon registry`);
      const png = fs.readFileSync(path.join(ROOT, paths[name]));
      assert.equal(png.toString("ascii", 1, 4), "PNG");
      const width = png.readUInt32BE(16);
      const height = png.readUInt32BE(20);
      if (name === town.icon) {
        // The landmark picture is a trimmed cut-out in its own proportions (palette PNG with transparency, or RGBA), not a 256px square.
        assert.ok([3, 6].includes(png[25]), `${name} keeps transparency (palette or RGBA)`);
        assert.ok(Math.max(width, height) <= 384, `${name} stays small enough to precache`);
      } else {
        assert.equal(width, 256, `${name} width`);
        assert.equal(height, 256, `${name} height`);
        assert.equal(png[25], 6, `${name} is RGBA`);
      }
      assert.ok(fs.existsSync(path.join(ROOT, "data/icons/src", `${name}.png`)), `${name} keeps its master under data/icons/src`);
    }
  }
});

test("the walk and activity icons are registered 256x256 RGBA PNGs", () => {
  const paths = RULES.ICON_PATHS;
  for (const name of [
    "save-forest", "pub-crawl", "turpins-trail", "boudica-hillforts",
    "royal-hunting-forest", "walks-waymarked", "walks-walking",
  ]) {
    assert.ok(paths[name], `${name} is in the icon registry`);
    const png = fs.readFileSync(path.join(ROOT, paths[name]));
    assert.equal(png.toString("ascii", 1, 4), "PNG");
    assert.equal(png.readUInt32BE(16), 256, `${name} width`);
    assert.equal(png.readUInt32BE(20), 256, `${name} height`);
    assert.equal(png[25], 6, `${name} is RGBA`);
  }
  // "leyton" alone would also match the live town-leytonstone, so name each future icon exactly.
  for (const later of ["leyton", "abridge", "waltham-abbey"]) {
    for (const name of [later, `town-${later}`, `town-${later}-sign`]) {
      assert.ok(!(name in paths), `${name} stays out of the live icon registry until the town launches`);
    }
  }
});

test("town names on a 390x844 phone map never cover each other, and the open town stays put and on top", () => {
  const { placeTownPlaques } = require("../js/towns.js");
  const wanted = [
    ["epping", 291, 68, 130], ["theydon-bois", 268, 136, 180], ["high-beach", 158, 157, 162], ["loughton", 211, 180, 148],
    ["chingford", 101, 237, 152], ["buckhurst-hill", 175, 244, 180], ["woodford", 150, 310, 150], ["wanstead", 163, 380, 152],
    ["leytonstone", 123, 387, 170],
  ].map(([slug, x, y, width]) => ({ slug, x, y, width, height: 58, current: slug === "loughton" }));
  const view = { x: 0, y: 0, width: 390, height: 456 };
  const spots = placeTownPlaques(wanted, view, { margin: 6, gap: 3, step: 6, reach: 320 });
  const boxes = wanted.map((p) => ({ slug: p.slug, ...spots[p.slug], width: p.width, height: p.height }));
  for (const a of boxes) {
    assert.ok(a.x >= 6 && a.y >= 6 && a.x + a.width <= 384 && a.y + a.height <= 450, `${a.slug} is inside the map`);
    for (const b of boxes) {
      if (a.slug >= b.slug) continue;
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      assert.ok(apart, `${a.slug} and ${b.slug} do not overlap`);
    }
  }
  const loughton = boxes.find((b) => b.slug === "loughton");
  assert.deepEqual([loughton.x, loughton.y], [211 - 74, 180 - 29], "the open town keeps its place");
  for (const p of wanted) {
    const b = boxes.find((x) => x.slug === p.slug);
    assert.ok(Math.hypot(b.x + b.width / 2 - p.x, b.y + 29 - p.y) <= 250, `${p.slug} stays near its town`);
  }
  assert.deepEqual(placeTownPlaques(wanted.slice().reverse(), view, { margin: 6, gap: 3, step: 6, reach: 320 }), spots, "order of input does not matter");
});

test("town name placement is reused for an unchanged map and redone when the view, a name or the open town changes", () => {
  const { placeTownPlaques } = require("../js/towns.js");
  const options = { margin: 6, gap: 3, step: 6, reach: 320 };
  const wanted = (current) => [["a-town", 100, 100, 140], ["b-town", 120, 110, 140], ["c-town", 110, 120, 140]]
    .map(([slug, x, y, width]) => ({ slug, x, y, width, height: 58, current: slug === current }));
  const view = { x: 0, y: 0, width: 390, height: 456 };
  const first = placeTownPlaques(wanted("a-town"), view, options);
  assert.equal(placeTownPlaques(wanted("a-town"), { ...view }, { ...options }), first, "a redraw with nothing moved reuses the placement");
  assert.notEqual(placeTownPlaques(wanted("a-town"), { ...view, width: 380 }, options), first, "a resized map is placed again");
  const moved = wanted("a-town"); moved[1].x += 30;
  const shifted = placeTownPlaques(moved, { ...view, width: 380 }, options);
  assert.notEqual(shifted, first, "a panned town is placed again");
  const reopened = placeTownPlaques(wanted("c-town"), { ...view, width: 380 }, options);
  assert.notEqual(reopened, shifted, "a different open town is placed again");
  assert.deepEqual(Object.keys(reopened).sort(), ["a-town", "b-town", "c-town"]);
  const wider = wanted("c-town"); wider[0].width = 200;
  assert.notEqual(placeTownPlaques(wider, { ...view, width: 380 }, options), reopened, "a changed name width is placed again");
});

test("the About tab reads count tiles, story, royal card, then the neighbouring places", () => {
  const { townAboutMarkup } = require("../js/towns.js");
  const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const stats = [{ href: "/places/waltham-abbey/pubs/", count: 4, label: "pubs", iconHtml: "" }];
  const town = {
    slug: "waltham-abbey", name: "Waltham Abbey",
    story: { text: "A market town beside the abbey.", sources: [{ url: "https://example.org/a", label: "Example" }] },
    royal: { fact: "In 1253, Henry III granted Waltham Abbey a market.", figure: "1253" },
  };
  const neighbours = [{ slug: "epping", name: "Epping", tagline: "A market town." }];
  const html = townAboutMarkup(town, [], 0, escape, null, { stats, neighbours });
  const tiles = html.indexOf('class="town-stats"');
  const royal = html.indexOf("data-town-royal");
  const story = html.indexOf("A market town beside the abbey");
  assert.ok(tiles > -1 && royal > -1 && story > -1, "tiles, royal card and story are all shown");
  const neighbour = html.indexOf("town-neighbours");
  assert.ok(neighbour > -1, "the neighbouring places are shown");
  assert.ok(tiles < story, "the tiles come before the story");
  assert.ok(story < royal, "the royal card sits under the story text");
  assert.ok(royal < neighbour, "the royal card comes before the neighbouring places");
  const noStory = townAboutMarkup({ ...town, story: undefined }, [], 0, escape, null, { stats, neighbours });
  assert.ok(noStory.indexOf('class="town-stats"') < noStory.indexOf("data-town-royal"), "with no story the royal card follows the tiles");
});

test("the About tab shows one count tile per category, each linking to its category page", () => {
  const { townAboutMarkup } = require("../js/towns.js");
  const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const stats = [
    { href: "/places/loughton/pubs/", count: 10, label: "pubs", iconHtml: "" },
    { href: "/places/loughton/cafes/", count: 1, label: "café", iconHtml: "" },
  ];
  const town = { slug: "loughton", name: "Loughton" };
  const html = townAboutMarkup(town, ["10 pubs"], 0, escape, null, { stats });
  assert.equal((html.match(/<a class="town-stat"/g) || []).length, 2);
  assert.match(html, /<a class="town-stat" href="\/places\/loughton\/pubs\/"><strong class="town-stat-count">10<\/strong> <span class="town-stat-label">pubs<\/span><\/a>/);
  assert.match(html, /<a class="town-stat" href="\/places\/loughton\/cafes\/"><strong class="town-stat-count">1<\/strong> <span class="town-stat-label">café<\/span><\/a>/);
  assert.match(html, /<h\d class="detail-section-heading sr-only" id="townStatsHeading">In the parish</, "the title stays for assistive tech but is not shown");
  assert.doesNotMatch(html, /sits at the edge of Epping Forest/, "the opening line was dropped");
  assert.match(townAboutMarkup({ ...town, borderQuality: "approximate" }, [], 0, escape, null, { stats }), /class="detail-section-heading sr-only" id="townStatsHeading">In the area</);
  assert.doesNotMatch(townAboutMarkup(town, ["10 pubs"], 0, escape, null, {}), /town-stat/, "no stats, the old sentence");
});

// Town labels on the places map: a tier is used only when every label sits beside its own town.
const labelView = { x: 0, y: 0, width: 300, height: 600 };
const labelBox = (slug, x, y, width = 100, height = 30) => ({ slug, x, y, width, height, current: false });
const labelOptions = { margin: 6, gap: 3, step: 4, reach: 26 };

test("plaques are kept when they all fit beside their towns", () => {
  const { placeTownPlaques, townLabelsFit } = require("../js/towns.js");
  const boxes = [labelBox("a", 80, 100), labelBox("b", 200, 300), labelBox("c", 100, 500)];
  const spots = placeTownPlaques(boxes, labelView, labelOptions);
  assert.equal(townLabelsFit(boxes, spots, labelView, 18), true);
});

test("town names drop to pins when plaques would sit far from their towns", () => {
  const { placeTownPlaques, townLabelsFit } = require("../js/towns.js");
  const boxes = Array.from({ length: 6 }, (_, i) => labelBox(`t${i}`, 150, 300 + i * 6));
  const spots = placeTownPlaques(boxes, labelView, { ...labelOptions, reach: 300 });
  assert.equal(townLabelsFit(boxes, spots, labelView, 18), false);
});

test("a label that cannot stay clear of another is not accepted as fitting", () => {
  const { townLabelsFit } = require("../js/towns.js");
  const boxes = [labelBox("a", 100, 100), labelBox("b", 110, 105)];
  const spots = { a: { x: 50, y: 85 }, b: { x: 60, y: 90 } };
  assert.equal(townLabelsFit(boxes, spots, labelView, 18), false);
});

test("a pin's name goes below its pin when there is room", () => {
  const { placeTownPinNames } = require("../js/towns.js");
  const out = placeTownPinNames([{ slug: "a", x: 150, y: 100, nameWidth: 60, nameHeight: 15 }], labelView, { icon: 30, gap: 1 });
  assert.deepEqual(out.a, { x: 120, y: 116 });
});

test("a pin's name is dropped rather than drawn over another pin", () => {
  const { placeTownPinNames } = require("../js/towns.js");
  const view = { x: 0, y: 0, width: 120, height: 40 };
  // Pin a fills the view's height and b sits right of it, so a's name has no clear side.
  const out = placeTownPinNames([
    { slug: "a", x: 20, y: 20, nameWidth: 80, nameHeight: 15 },
    { slug: "b", x: 60, y: 20, nameWidth: 30, nameHeight: 15 },
  ], view, { icon: 30, gap: 1 });
  assert.equal(out.a, null);
});

test("pin names never overlap each other or a pin", () => {
  const { placeTownPinNames } = require("../js/towns.js");
  const pins = [0, 1, 2, 3, 4].map((i) => ({ slug: `p${i}`, x: 60 + i * 40, y: 100 + (i % 2) * 20, nameWidth: 70, nameHeight: 15 }));
  const out = placeTownPinNames(pins, labelView, { icon: 30, gap: 1 });
  const rects = [];
  for (const pin of pins) {
    rects.push({ x: pin.x - 15, y: pin.y - 15, w: 30, h: 30 });
    if (out[pin.slug]) rects.push({ ...out[pin.slug], w: 70, h: 15 });
  }
  for (let i = 0; i < rects.length; i += 1) for (let j = i + 1; j < rects.length; j += 1) {
    const a = rects[i], b = rects[j];
    assert.equal(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, false);
  }
});

test("town labels off screen do not stop a tier fitting, and an empty list fits", () => {
  const { townLabelsFit } = require("../js/towns.js");
  // Two towns off the left edge would be clamped on top of each other; the visible one sits where it is wanted.
  const boxes = [labelBox("seen", 150, 300), labelBox("off1", -400, 300), labelBox("off2", -420, 305)];
  const spots = { seen: { x: 100, y: 285 }, off1: { x: 6, y: 285 }, off2: { x: 6, y: 290 } };
  assert.equal(townLabelsFit(boxes, spots, labelView, 18), true);
  assert.equal(townLabelsFit([], {}, labelView, 18), true);
});

test("the town label decision is reused for an unchanged frame and recomputed when the view moves", () => {
  const { townLabelDecision } = require("../js/towns.js");
  let runs = 0;
  const compute = () => { runs += 1; return { run: runs }; };
  const first = townLabelDecision("view-a|town:1:2", compute);
  assert.equal(townLabelDecision("view-a|town:1:2", compute), first, "same key, same result");
  assert.equal(runs, 1);
  const moved = townLabelDecision("view-b|town:1:2", compute);
  assert.notEqual(moved, first);
  assert.equal(runs, 2);
});

test("a pin's name keeps clear of a ring larger than its icon", () => {
  const { placeTownPinNames } = require("../js/towns.js");
  // Ring box 36 (icon 30 plus ring and stroke): the name starts below 100 + 18 + gap, not below the 30px icon.
  const out = placeTownPinNames([{ slug: "a", x: 150, y: 100, nameWidth: 60, nameHeight: 15 }], labelView, { icon: 36, gap: 2 });
  assert.deepEqual(out.a, { x: 120, y: 120 });
});
test("townStatEntries drops empty categories, reads singular or plural, and the history tile uses its title noun", () => {
  const { townStatEntries } = require("../js/towns.js");
  const town = { slug: "loughton" };
  const entries = townStatEntries(town, [
    { def: { key: "pubs", singular: "pub", noun: "pubs" }, count: 0, iconHtml: "<i></i>" },
    { def: { key: "cafes", singular: "cafe", noun: "cafes", titleSingular: "café", titleNoun: "cafés" }, count: 1 },
    { def: { key: "history", singular: "history place", noun: "history places", titleNoun: "history sites" }, count: 3, iconHtml: "<i></i>" },
  ]);
  assert.equal(entries.length, 2, "a category with no places has no tile");
  assert.deepEqual(entries.map((entry) => entry.label), ["café", "history sites"]);
  assert.deepEqual(entries.map((entry) => entry.count), [1, 3]);
  assert.equal(entries[1].iconHtml, "<i></i>");
  assert.equal(entries[0].iconHtml, "");
});

test("the About count tiles end with a walks tile only when walks start in the town", () => {
  const { townAboutMarkup } = require("../js/towns.js");
  const escape = (text) => String(text);
  const icon = (name) => `<img data-icon="${name}">`;
  const stats = [{ href: "/places/loughton/pubs/", count: 2, label: "pubs", iconHtml: "" }];
  const town = { slug: "loughton", name: "Loughton" };
  assert.doesNotMatch(townAboutMarkup(town, [], 0, escape, icon, { stats }), /walks/);
  const html = townAboutMarkup(town, [], 3, escape, icon, { stats });
  assert.match(html, /<a class="town-stat" href="\/places\/loughton\/walks\/"><span class="town-stat-icon" aria-hidden="true"><img data-icon="walks-walking"><\/span><strong class="town-stat-count">3<\/strong> <span class="town-stat-label">walks<\/span><\/a>/);
  assert.match(townAboutMarkup(town, [], 1, escape, icon, { stats }), />walk<\/span>/);
});

test("a town row ends in a decorative chevron, as button and as link", () => {
  const { townRowMarkup } = require("../js/towns.js");
  const esc = (v) => String(v);
  for (const row of [townRowMarkup({ slug: "x", name: "X", tagline: "t", iconHtml: "<i></i>" }, esc), townRowMarkup({ href: "/places/x/", slug: "x", name: "X", tagline: "t" }, esc)]) {
    assert.match(row, /<span class="town-row-chevron" aria-hidden="true">›<\/span><\/(button|a)>$/);
  }
});

test("a pin's name is never placed over the reader's dot or its You chip", () => {
  const { placeTownPinNames } = require("../js/towns.js");
  const view = { x: 0, y: 0, width: 390, height: 456 };
  const pin = { slug: "loughton", x: 200, y: 200, nameWidth: 60, nameHeight: 15 };
  const dot = { x: 160, y: 218, w: 80, h: 60 }; // sits where the name goes by default (below the pin)
  const free = placeTownPinNames([pin], view, { icon: 36, gap: 2 });
  assert.ok(free.loughton.y > 200, "with nothing there the name goes under the pin");
  const spot = placeTownPinNames([pin], view, { icon: 36, gap: 2, avoid: [dot] }).loughton;
  const name = spot && { x: spot.x, y: spot.y, w: 60, h: 15 };
  assert.ok(name, "a clear spot exists, so the name is still placed");
  assert.ok(name.x >= dot.x + dot.w || dot.x >= name.x + name.w || name.y >= dot.y + dot.h || dot.y >= name.y + name.h, "the name clears the dot");
});

test("a pin that would cover the reader's dot is nudged just clear of it", () => {
  const { nudgeTownPinsClear } = require("../js/towns.js");
  const view = { x: 0, y: 0, width: 390, height: 456 };
  const dot = { x: 180, y: 180, w: 40, h: 40 };
  const [near, far] = nudgeTownPinsClear([{ slug: "a", x: 200, y: 200 }, { slug: "b", x: 50, y: 50 }], view, { icon: 36, pad: 2, avoid: [dot] });
  const box = { x: near.x - 18, y: near.y - 18, w: 36, h: 36 };
  assert.ok(box.x >= dot.x + dot.w || dot.x >= box.x + box.w || box.y >= dot.y + dot.h || dot.y >= box.y + box.h, "the pin no longer covers the dot");
  assert.ok(Math.hypot(near.x - 200, near.y - 200) < 60, "it moves only as far as it must");
  assert.deepEqual([far.x, far.y], [50, 50], "a pin already clear stays put");
});

test("chips do not count as fitting when one covers the reader's dot, and plaques are placed around it", () => {
  const { placeTownPlaques, townLabelsFit } = require("../js/towns.js");
  const view = { x: 0, y: 0, width: 390, height: 456 };
  const boxes = [{ slug: "loughton", x: 200, y: 200, width: 100, height: 30 }];
  const options = { margin: 6, gap: 3, step: 4, reach: 40 };
  const clear = placeTownPlaques(boxes, view, options);
  assert.ok(townLabelsFit(boxes, clear, view, 30), "fits with the dot elsewhere");
  const dot = [{ x: 190, y: 185, w: 80, h: 60 }];
  assert.equal(townLabelsFit(boxes, clear, view, 30, dot), false, "a label over the dot does not fit");
  const around = placeTownPlaques(boxes, view, { ...options, reach: 80, avoid: dot });
  assert.ok(townLabelsFit(boxes, around, view, 80, dot), "moved clear of the dot it fits again");
  assert.notDeepEqual(around, clear);
});

test("the plaque tier is offered only once the map is zoomed well past the towns overview", () => {
  const { townLabelTierNames } = require("../js/towns.js");
  assert.deepEqual(townLabelTierNames(2, 2), ["chip"], "the overview uses chips");
  assert.deepEqual(townLabelTierNames(3.1, 2), ["chip"], "a little zoom still uses chips");
  assert.deepEqual(townLabelTierNames(3.2, 2), ["plaque", "chip"], "zoomed in 1.6x offers plaques");
  assert.deepEqual(townLabelTierNames(5, 0), ["chip"], "without an overview scale the overview is assumed");
});

test("every town in data/towns.json has a short tagline of at most six words", () => {
  const { towns } = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "towns.json"), "utf8"));
  assert.ok(towns.length >= 9);
  for (const town of towns) {
    assert.equal(typeof town.tagline, "string", `${town.slug} has a tagline`);
    const words = town.tagline.trim().split(/\s+/);
    assert.ok(town.tagline.trim() && words.length <= 6, `${town.slug}'s tagline "${town.tagline}" is 1 to 6 words`);
  }
});

test("a town's tagline must be a short line", () => {
  assert.throws(() => validateTowns(mutated((t) => { delete t.tagline; })), /tagline/);
  assert.throws(() => validateTowns(mutated((t) => { t.tagline = "one two three four five six seven"; })), /tagline/);
  assert.doesNotThrow(() => validateTowns(mutated((t) => { t.tagline = "A Victorian escape in the Forest"; })), "six words are allowed");
});

test("the town tagline is the tagline field, else the first sentence of the story, and the sheet line carries it", () => {
  const { townTagline, townSheetLineMarkup, townRowMarkup } = require("../js/towns.js");
  const esc = (v) => String(v);
  const story = { text: "First sentence here. Second one." };
  assert.equal(townTagline({ tagline: "Forest-edge market town", story }), "Forest-edge market town");
  assert.equal(townTagline({ story }), "First sentence here.");
  assert.equal(townTagline({ story: null }), "");
  assert.equal(townSheetLineMarkup({ tagline: "Forest-edge market town" }, esc), '<span class="town-sheet-tagline">Forest-edge market town</span>');
  assert.equal(townSheetLineMarkup({ story: null }, esc), "");
  assert.match(townRowMarkup({ slug: "x", name: "X", tagline: townTagline({ tagline: "Short line" }) }, esc), /<span class="nearest-meta">Short line<\/span>/);
});

test("the forest header line is the town tagline's markup with the forest's one line of text", () => {
  const { forestSheetLineMarkup, townSheetLineMarkup, FOREST_TAGLINE } = require("../js/towns.js");
  const esc = (v) => String(v).replace(/'/g, "&#39;");
  assert.equal(FOREST_TAGLINE, "Explore the forest and its history");
  assert.ok(FOREST_TAGLINE.length <= 34, "short enough for one line beside the sign on a 360px phone");
  assert.equal(forestSheetLineMarkup(esc), '<span class="town-sheet-tagline">Explore the forest and its history</span>');
  assert.equal(forestSheetLineMarkup(esc).replace(FOREST_TAGLINE.replace("'", "&#39;"), "X"), townSheetLineMarkup({ tagline: "X" }, esc));
});

test("the list footer CTA is one link with its label and a trailing arrow, and no hint line", () => {
  const { listCtaMarkup } = require("../js/towns.js");
  const cta = listCtaMarkup({ href: "/walks", label: "See all <walks>", hint: "Every route", iconHtml: "<svg></svg>", attrs: "data-all-walks" });
  assert.equal((cta.match(/<a /g) || []).length, 1);
  assert.match(cta, /href="\/walks"[^>]*data-all-walks/);
  assert.match(cta, /See all &lt;walks&gt;<\/span><span class="list-cta-arrow" aria-hidden="true">\u2192</);
  assert.doesNotMatch(cta, /hint|Every route|chevron/);
  assert.match(listCtaMarkup({ href: "/places/", label: "Explore" }), />Explore</);
  assert.doesNotMatch(listCtaMarkup({ href: "/places/", label: "Explore" }), /list-cta-icon|<img|<svg/, "no icon given, no icon slot");
  assert.match(cta, /list-cta-icon/, "an icon given still draws its slot");
});

test("a town's Trees tile shows its count and opens the Nearby list, and is hidden under the threshold", () => {
  const { townAboutMarkup, TOWN_TREE_TILE_MIN } = require("../js/towns.js");
  const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const stats = [{ href: "/places/loughton/pubs/", count: 10, label: "pubs", iconHtml: "" }];
  const about = (treeCount) => townAboutMarkup({ slug: "loughton", name: "Loughton", treeCount }, [], 0, escape, (name) => `<img data-icon="${name}">`, { stats });
  const html = about(12506);
  assert.match(html, /<a class="town-stat" href="\/places\/loughton\/nearby\/" data-town-chip="trees"><span class="town-stat-icon" aria-hidden="true"><img data-icon="tree"><\/span><strong class="town-stat-count">12,506<\/strong> <span class="town-stat-label">trees<\/span><\/a>/);
  assert.match(about(TOWN_TREE_TILE_MIN), /data-town-chip="trees"/, "at the threshold the tile shows");
  assert.doesNotMatch(about(TOWN_TREE_TILE_MIN - 1), /data-town-chip/, "under the threshold it is hidden");
  assert.doesNotMatch(about(undefined), /data-town-chip/, "a town with no count shows no tile");
  assert.equal(TOWN_TREE_TILE_MIN, 10);
});

test("every town's treeCount in data/towns.json matches the veteran tree register", () => {
  const { treeCountsByTown, withTreeCounts } = require("../scripts/sync-town-tree-counts.js");
  const text = fs.readFileSync(path.join(ROOT, "data", "towns.json"), "utf8");
  const { towns } = JSON.parse(text);
  const counts = treeCountsByTown(towns);
  for (const town of towns) assert.equal(town.treeCount, counts.get(town.slug), `${town.slug}: run npm run sync:tree-counts`);
  assert.equal(withTreeCounts(text, counts), text, "the file is already in sync");
  assert.ok(counts.get("loughton") > 1000, "Loughton holds the most trees");
});

test("royalSourcesMarkup is one Sources section of safe new-tab links; the fact card carries none and a town has none", () => {
  const { royalFactMarkup, royalSourcesMarkup } = require("../js/towns.js");
  const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const draw = (name) => `<i>${name}</i>`;
  const royal = { fact: "Traced back to 1752.", figure: "1752", icon: "history", sources: [{ label: "County History", url: "https://example.org/a" }, { label: "Bad", url: "javascript:alert(1)" }] };
  assert.doesNotMatch(royalFactMarkup({ royal }, esc, draw), /sources-block/, "the card alone has no sources");
  const html = royalSourcesMarkup({ royal });
  assert.equal((html.match(/sources-heading/g) || []).length, 1);
  assert.match(html, /<h3 class="detail-section-heading sources-heading">Sources<\/h3>/);
  assert.match(html, /<a class="sources-row" href="https:\/\/example\.org\/a" target="_blank" rel="noopener noreferrer">/);
  assert.doesNotMatch(html, /javascript:/);
  assert.equal((html.match(/sources-row"/g) || []).length, 1);
  assert.equal(royalSourcesMarkup({ royal: { ...royal, sources: undefined } }), "");
  assert.equal(royalSourcesMarkup({}), "");
});

test("each town's About picture is shown at its own proportions, so it never stretches or shifts", () => {
  const { townAboutMarkup } = require("../js/towns.js");
  const towns = loadTowns(ROOT);
  for (const town of towns) {
    const file = fs.readFileSync(path.join(ROOT, RULES.ICON_PATHS[town.icon]));
    const ratio = file.readUInt32BE(16) / file.readUInt32BE(20);
    const iconHtml = (name, cls) => `<img class="${cls}" src="${name}.png" alt="" loading="eager" decoding="sync">`;
    const html = townAboutMarkup({ ...town, story: { text: "A story." } }, [], 0, (v) => String(v), iconHtml, {});
    const match = html.match(/<img width="(\d+)" height="(\d+)"[^>]*town-about-image/);
    assert.ok(match, `${town.slug} shows its picture`);
    assert.ok(Math.abs(match[1] / match[2] - ratio) / ratio < 0.03, `${town.slug} width/height match the picture`);
  }
});

// Badge pills: a town's badge and name are one label; names that do not fit are dropped, never overlapped, and the badge always stays.
const phoneView = { x: 0, y: 0, width: 390, height: 600 };
const pillTown = (slug, x, y, width = 150, current = false) => ({ slug, x, y, size: 100, current, width, height: 34, badgeWidth: 22 });
const pillRect = (t, s) => ({ x: s.x, y: s.y, w: s.named ? t.width : t.badgeWidth, h: t.height });
const pillOptions = { margin: 6, gap: 3, step: 4, reach: 24 };
const rectsClash = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("every town keeps its badge on a phone and names never overlap, even when towns crowd together", () => {
  const { placeTownBadgePills } = require("../js/towns.js");
  const towns = [
    pillTown("loughton", 250, 200), pillTown("epping", 330, 80), pillTown("buckhurst-hill", 200, 260), pillTown("theydon-bois", 340, 150),
    pillTown("chingford", 120, 330), pillTown("woodford", 110, 345), pillTown("wanstead", 150, 520), pillTown("leytonstone", 190, 522), pillTown("x", 170, 521), pillTown("high-beach", 190, 120),
  ];
  const spots = placeTownBadgePills(towns, phoneView, pillOptions);
  assert.equal(Object.keys(spots).length, towns.length);
  const named = towns.filter((t) => spots[t.slug].named);
  assert.ok(named.length >= 4, `only ${named.length} names kept`);
  assert.ok(named.length < towns.length, "this crowded layout should drop some names");
  for (const t of towns) {
    const r = pillRect(t, spots[t.slug]);
    assert.ok(r.x >= 0 && r.x + r.w <= phoneView.width && r.y >= 0 && r.y + r.h <= phoneView.height, `${t.slug} stays in view`);
    for (const o of towns) if (o !== t && spots[t.slug].named) assert.equal(rectsClash(r, pillRect(o, spots[o.slug])), false, `${t.slug} overlaps ${o.slug}`);
  }
});

test("a badge pill sits on its town with the pill running right, then mirrors left at the screen edge", () => {
  const { placeTownBadgePills } = require("../js/towns.js");
  const roomy = placeTownBadgePills([pillTown("a", 100, 200, 100)], phoneView, pillOptions).a;
  assert.deepEqual([roomy.side, roomy.named, roomy.x], ["right", true, 100 - 11]);
  const edge = placeTownBadgePills([pillTown("b", 370, 200, 100)], phoneView, pillOptions).b;
  assert.deepEqual([edge.side, edge.named], ["left", true]);
});

test("badge pills keep clear of the reader's dot and You chip", () => {
  const { placeTownBadgePills } = require("../js/towns.js");
  const you = { x: 140, y: 190, w: 60, h: 36 };
  const towns = [pillTown("a", 150, 205), pillTown("b", 300, 205)];
  const spots = placeTownBadgePills(towns, phoneView, { ...pillOptions, avoid: [you] });
  for (const t of towns) assert.equal(rectsClash(pillRect(t, spots[t.slug]), you), false, `${t.slug} covers You`);
});
