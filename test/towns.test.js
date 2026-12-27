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
const { pngPixels } = require("../scripts/lib/icon-fit.js");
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
    "camera bounds the wrong way round": [(t) => { t.cameraBounds = [t.bounds[2], t.bounds[1], t.bounds[0], t.bounds[3]]; }, /cameraBounds must have west < east/],
    "camera bounds that leave the centre out": [(t) => { t.cameraBounds = [t.centre.lon + 0.001, t.bounds[1], t.bounds[2] + 0.01, t.bounds[3]]; }, /centre is outside cameraBounds/],
    "a border vertex outside the bounds": [(t) => { t.bounds = [t.bounds[0] + 0.005, ...t.bounds.slice(1)]; }, /outside bounds/],
    "a real polygon with no ODbL attribution": [(t) => { t.borderQuality = "osm_polygon"; t.borderSource = "somewhere"; }, /borderSource must name ODbL/],
    "a real polygon with no source at all": [(t) => { t.borderQuality = "osm_polygon"; delete t.borderSource; }, /borderSource must name ODbL/],
    "a ward union with no ONS attribution": [(t) => { t.borderQuality = "ons_ward_union"; t.borderSource = "somewhere"; }, /borderSource must name ONS and Open Government Licence/],
    "a ward union with no licence": [(t) => { t.borderQuality = "ons_ward_union"; t.borderSource = "ONS Wards"; }, /borderSource must name ONS and Open Government Licence/],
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

test("a point is in a town exactly when a line from it crosses that town's border an odd number of times", () => {
  const plain = (ring, lon, lat) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [[xi, yi], [xj, yj]] = [ring[i], ring[j]];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  for (const town of loadTowns(ROOT)) {
    const [west, south, east, north] = town.bounds;
    const wrong = [];
    // All over it and a little beside it, and at the height of each of its corners, where a crossing is easily counted twice or not at all.
    const points = town.border.flatMap(([lon, lat]) => [[lon - 1e-7, lat], [lon + 1e-7, lat], [(west + east) / 2, lat]]);
    for (let i = -2; i <= 62; i += 1) for (let j = -2; j <= 62; j += 1) points.push([west + ((east - west) * i) / 60, south + ((north - south) * j) / 60]);
    for (const [lon, lat] of points) {
      const inBounds = lon >= west && lon <= east && lat >= south && lat <= north;
      if (pointInTown(town, lon, lat) !== (inBounds && plain(town.border, lon, lat))) wrong.push([lon, lat]);
    }
    assert.deepEqual(wrong, [], town.slug);
  }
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

test("data/towns.json holds the v1 towns in precedence order", () => {
  const towns = loadTowns(ROOT);
  assert.deepEqual(towns.map((t) => t.slug), V1_TOWN_SLUGS);
  assert.deepEqual(V1_TOWN_SLUGS, [
    "loughton", "epping", "buckhurst-hill", "theydon-bois", "chingford",
    "woodford", "wanstead", "leytonstone", "walthamstow", "leyton", "waltham-abbey", "high-beach",
  ]);
  const highBeach = towns.find((t) => t.slug === "high-beach");
  assert.equal(highBeach.parish, false);
  assert.equal(highBeach.borderQuality, "ons_ward_union", "drawn solid like the other ward unions");
  assert.deepEqual(highBeach.border[0], highBeach.border[highBeach.border.length - 1], "a closed ring");
  assert.ok(highBeach.border.length > 100, "a real ward outline, not a hand-built circle");
  assert.equal(townForPoint(towns, 0.0312, 51.6615).slug, "high-beach", "the centre point is in High Beach");
  const wardUnions = ["chingford", "woodford", "wanstead", "leytonstone", "walthamstow", "leyton", "waltham-abbey", "high-beach"];
  for (const town of towns) {
    // The ONS ward unions, High Beach included, are areas, not parishes.
    assert.equal(town.parish, !wardUnions.includes(town.slug), `${town.slug} parish flag`);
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
    else if (town.borderQuality === "ons_ward_union") {
      assert.match(town.borderSource, /ONS/, `${town.slug}: attribution`);
      assert.match(town.borderSource, /Open Government Licence/, `${town.slug}: licence`);
      assert.doesNotMatch(town.borderSource, /ODbL|OpenStreetMap/, `${town.slug}: not claiming OpenStreetMap`);
    } else assert.ok(!/ODbL|OpenStreetMap|ONS|Ordnance/i.test(town.borderSource), `${town.slug}: no invented source`);
  }
});

test("Chingford, Woodford, Wanstead, Leytonstone, Walthamstow, Leyton, Waltham Abbey and High Beach have real ONS ward borders and no longer read as approximate", () => {
  const towns = loadTowns(ROOT);
  const { townAboutMarkup, townCategoryCountLine } = require("../js/towns.js");
  const escape = (value) => String(value);
  for (const slug of ["chingford", "woodford", "wanstead", "leytonstone", "walthamstow", "leyton", "waltham-abbey", "high-beach"]) {
    const town = towns.find((t) => t.slug === slug);
    assert.equal(town.borderQuality, "ons_ward_union", `${slug} border quality`);
    assert.equal(town.parish, false, `${slug} is a ward union, not a parish`);
    const ring = town.border;
    assert.deepEqual(ring[0], ring[ring.length - 1], `${slug} ring is closed`);
    assert.ok(ring.length - 1 >= 20, `${slug} is a real shape, not a hand-drawn few points`);
    assert.ok(pointInTown(town, town.centre.lon, town.centre.lat), `${slug} contains its own centre`);
    assert.doesNotMatch(town.borderSource, /approximate/i, `${slug} source`);
    const about = townAboutMarkup(town, ["10 pubs"], 0, escape, null, { stats: [] });
    assert.doesNotMatch(about, /approximate/i, `${slug} About text`);
    assert.match(about, /in the area/, `${slug} counts are for the area`);
    assert.equal(townCategoryCountLine({ noun: "pubs", singular: "pub" }, 3, town), "3 pubs in the area");
  }
});

test("Leytonstone covers the Leytonstone, Cann Hall, Cathall and Forest wards, and Grove Green is in Leyton", () => {
  const towns = loadTowns(ROOT);
  const leytonstone = towns.find((t) => t.slug === "leytonstone");
  // One point well inside each ward, away from the shared edges.
  const wards = {
    "Leytonstone": [0.009, 51.5683, "leytonstone"], "Cann Hall": [0.011, 51.5574, "leytonstone"], "Cathall": [-0.0015, 51.5586, "leytonstone"],
    "Forest, south-west of Whipps Cross Road": [0.0, 51.579, "leytonstone"], "Forest, north-east of it": [0.0095, 51.579, "leytonstone"],
    "Grove Green": [-0.004, 51.5643, "leyton"], "Leyton": [-0.012, 51.5585, "leyton"], "Lea Bridge": [-0.02, 51.565, "leyton"],
  };
  for (const [ward, [lon, lat, slug]] of Object.entries(wards)) {
    assert.equal(townForPoint(towns, lon, lat)?.slug, slug, `${ward} ward is in ${slug}`);
  }
  // Neighbouring areas stay theirs.
  assert.equal(townForPoint(towns, 0.0295, 51.5795).slug, "wanstead");
  assert.deepEqual(leytonstone.bounds, [-0.012846, 51.549923, 0.021523, 51.583809]);
  assert.ok(pointInTown(leytonstone, leytonstone.centre.lon, leytonstone.centre.lat), "the centre is inside the outline");
});

test("Waltham Abbey's church and town centre are in Waltham Abbey, and High Beach stays High Beach", () => {
  const towns = loadTowns(ROOT);
  assert.equal(townForPoint(towns, -0.0034, 51.6875).slug, "waltham-abbey", "the abbey church and market");
  assert.equal(townForPoint(towns, 0.0312, 51.6615).slug, "high-beach", "High Beach ward is not part of the town");
  const town = towns.find((t) => t.slug === "waltham-abbey");
  assert.equal(town.story.links[0].id, "manual/waltham-abbey-church", "the story links to the abbey church");
});

// Metres of `town`'s border that run within 30 m of `other`'s: how much edge the two share on the ground.
function sharedBorderMetres(town, other) {
  const metres = ([lon, lat]) => [lon * 111320 * Math.cos((51.6 * Math.PI) / 180), lat * 110540];
  const ring = other.border.map(metres);
  const near = ([x, y]) => ring.slice(1).some(([bx, by], i) => {
    const [ax, ay] = ring[i];
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
    return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) <= 30;
  });
  const points = town.border.map(metres);
  let shared = 0;
  points.slice(1).forEach(([bx, by], i) => {
    const [ax, ay] = points[i];
    const length = Math.hypot(bx - ax, by - ay);
    const steps = Math.ceil(length / 10);
    for (let k = 0; k < steps; k += 1) {
      const at = (k + 0.5) / steps;
      if (near([ax + (bx - ax) * at, ay + (by - ay) * at])) shared += length / steps;
    }
  });
  return shared;
}

test("each southern town's About tab lists as neighbouring places exactly the towns it shares a border with", () => {
  const towns = loadTowns(ROOT);
  for (const slug of ["woodford", "wanstead", "leytonstone", "walthamstow", "leyton", "waltham-abbey"]) {
    const town = towns.find((t) => t.slug === slug);
    const touching = towns.filter((other) => other !== town && sharedBorderMetres(town, other) > 100).map((other) => other.slug);
    assert.deepEqual([...town.neighbours].sort(), touching.sort(), slug);
  }
});

test("the pubs, the bar and the Jack Cornwell plaque west of Leyton Green are listed under Leyton, and Whipps Cross Hospital stays in Leytonstone", () => {
  const { towns, grouped } = loadTownPlaces(ROOT);
  const listedUnder = (id) => towns.filter((town) => Object.values(grouped[town.slug]).flat().some((place) => String(place.id) === id)).map((town) => town.slug);
  const places = {
    "Prince of Wales": "way/444200909",
    "Chop Shop Tavern": "node/13717302373",
    "Leyton Calling": "node/12847089779",
    "Jack Cornwell plaque": "folklore-215",
    "Leyton Midland Road station": "node/6997668561",
  };
  assert.deepEqual(Object.fromEntries(Object.entries(places).map(([name, id]) => [name, listedUnder(id)])),
    Object.fromEntries(Object.keys(places).map((name) => [name, ["leyton"]])));
  assert.equal(townForPoint(towns, 0.0034702, 51.5774342).slug, "leytonstone", "Whipps Cross Hospital");
});

test("Whipps Cross Hospital, Hollow Pond and Leyton Flats are in Leytonstone", () => {
  const towns = loadTowns(ROOT);
  const slugAt = (lon, lat) => townForPoint(towns, lon, lat)?.slug;
  assert.equal(slugAt(0.0034702, 51.5774342), "leytonstone", "Whipps Cross Hospital");
  assert.equal(slugAt(0.0125, 51.5769), "leytonstone", "Hollow Pond");
  assert.equal(slugAt(0.0095, 51.579), "leytonstone", "Leyton Flats");
  assert.equal(slugAt(0.0, 51.579), "leytonstone", "the streets by the hospital");
  // Leyton and Leytonstone meet with no unnamed strip between them and no ground claimed by both.
  const both = towns.filter((town) => town.slug === "leyton" || town.slug === "leytonstone");
  const wrong = [];
  for (let lon = -0.01; lon <= 0.001; lon += 0.0002) {
    for (let lat = 51.565; lat <= 51.572; lat += 0.0001) {
      if (both.filter((town) => pointInTown(town, lon, lat)).length !== 1) wrong.push([lon, lat]);
    }
  }
  assert.deepEqual(wrong, []);
});

test("Leyton Midland Road and Leyton Underground stations are in Leyton", () => {
  const towns = loadTowns(ROOT);
  const places = loadPlaces(RULES, ROOT);
  for (const name of ["Leyton Midland Road", "Leyton"]) {
    const station = places.find((place) => place.category === "station" && place.name === name);
    assert.ok(station, `there is no station named ${name}`);
    assert.equal(townForPoint(towns, Number(station.longitude), Number(station.latitude))?.slug, "leyton", name);
  }
});

test("the National Rail and Underground filters list the stations in and beside the new towns", () => {
  const towns = loadTowns(ROOT);
  const places = loadPlaces(RULES, ROOT);
  const listed = (key) => new Set(places.filter((place) => RULES.matchesPlaceFilter(place, key)).map((place) => place.name));
  const rail = listed("national_rail");
  const underground = listed("underground");
  for (const name of ["St James Street", "Blackhorse Road", "Lea Bridge", "Waltham Cross", "Walthamstow Central"]) {
    assert.ok(rail.has(name), `${name} is under National Rail`);
  }
  for (const name of ["Walthamstow Central", "Blackhorse Road", "Leyton"]) assert.ok(underground.has(name), `${name} is under Underground`);
  assert.ok(!rail.has("Leyton"), "Leyton is on the Underground only");
  // The Royal Gunpowder Mills visitor railway is not a passenger service.
  for (const name of ["Powdermill Cut", "Long Walk", "Royal Gunpowder Mills Railway"]) assert.ok(!rail.has(name), `${name} is not a station`);

  const townOf = (name) => {
    const station = places.find((place) => place.category === "station" && place.name === name);
    return townForPoint(towns, station.longitude, station.latitude)?.slug;
  };
  assert.deepEqual(
    ["St James Street", "Blackhorse Road", "Walthamstow Central", "Lea Bridge", "Leyton"].map(townOf),
    ["walthamstow", "walthamstow", "walthamstow", "leyton", "leyton"],
  );
});

test("the Willow Trail start (Connaught Water) resolves to High Beach through the town lookup", () => {
  const towns = loadTowns(ROOT);
  assert.equal(townForPoint(towns, 0.025054, 51.637367).slug, "high-beach");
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
  assert.ok(!("underground" in counts["high-beach"]), "High Beach has no Underground station");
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

test("every v1 town has a landmark icon and a text-free signpost, a signpost registered as a 256x256 transparent PNG", () => {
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
        assert.equal(pngPixels(png).data[3], 0, `${name} has a transparent background`);
      }
      assert.ok(fs.existsSync(path.join(ROOT, "data/icons/src", `${name}.png`)), `${name} keeps its master under data/icons/src`);
    }
  }
});

test("the walk and activity icons are registered 256x256 transparent PNGs", () => {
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
    assert.equal(pngPixels(png).data[3], 0, `${name} has a transparent background`);
  }
  // Each future icon is named exactly.
  for (const later of ["abridge"]) {
    for (const name of [later, `town-${later}`, `town-${later}-sign`]) {
      assert.ok(!(name in paths), `${name} stays out of the live icon registry until the town launches`);
    }
  }
});



test("the About tab reads count tiles, story, royal card, then the neighbouring places", () => {
  const { townAboutMarkup } = require("../js/towns.js");
  const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const stats = [{ key: "pubs", href: "/places/waltham-abbey/pubs/", count: 4, label: "pubs", iconHtml: "" }, { key: "cafes", href: "/places/waltham-abbey/cafes/", count: 2, label: "cafés", iconHtml: "" }];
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

// Town labels on the places map.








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
  assert.match(html, /<a class="town-stat" href="\/places\/loughton\/walks\/"><span class="town-stat-icon" aria-hidden="true"><img data-icon="walks-waymarked"><\/span><strong class="town-stat-count">3<\/strong> <span class="town-stat-label">walks<\/span><\/a>/);
  assert.match(townAboutMarkup(town, [], 1, escape, icon, { stats }), />walk<\/span>/);
});

test("a town row ends in a decorative chevron, as button and as link", () => {
  const { townRowMarkup } = require("../js/towns.js");
  const esc = (v) => String(v);
  for (const row of [townRowMarkup({ slug: "x", name: "X", tagline: "t", iconHtml: "<i></i>" }, esc), townRowMarkup({ href: "/places/x/", slug: "x", name: "X", tagline: "t" }, esc)]) {
    assert.match(row, /<span class="town-row-chevron" aria-hidden="true">›<\/span><\/(button|a)>$/);
  }
});




test("a town label keeps one size per screen class, set by the map width alone", () => {
  const { townLabelTierFor, TOWN_PHONE_MAX_WIDTH } = require("../js/towns.js");
  assert.equal(TOWN_PHONE_MAX_WIDTH, 760, "the phone class is the app's bottom-sheet breakpoint");
  assert.equal(townLabelTierFor(390), "compact");
  assert.equal(townLabelTierFor(760), "compact");
  assert.equal(townLabelTierFor(761), "chip");
  assert.equal(townLabelTierFor(1440), "chip");
  assert.equal(townLabelTierFor(0), "chip", "an unmeasured map falls back to the wide size");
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

test("a town's notable trees tile shows its count and opens the Nearby list, and is left out with no trees", () => {
  const { townAboutMarkup } = require("../js/towns.js");
  const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const stats = [{ key: "pubs", href: "/places/loughton/pubs/", count: 10, label: "pubs", iconHtml: "" }];
  const about = (treeCount) => townAboutMarkup({ slug: "loughton", name: "Loughton", treeCount }, [], 0, escape, (name) => `<img data-icon="${name}">`, { stats });
  assert.match(about(12506), /<a class="town-stat" href="\/places\/loughton\/nearby\/" data-town-chip="trees"><span class="town-stat-icon" aria-hidden="true"><img data-icon="tree"><\/span><strong class="town-stat-count">12,506<\/strong> <span class="town-stat-label">notable trees<\/span><\/a>/);
  assert.match(about(1), />notable tree<\/span>/);
  assert.doesNotMatch(about(0), /data-town-chip/, "no veteran trees, no tile");
  assert.doesNotMatch(about(undefined), /data-town-chip/, "a town with no count shows no tile");
});

test("selectTownStatTiles leads with notable trees, pubs, walks and history, fills with the biggest other categories, and is always even", () => {
  const { selectTownStatTiles } = require("../js/towns.js");
  const tile = (key, count) => ({ key, count });
  const keys = (tiles) => selectTownStatTiles(tiles).map((entry) => entry.key);
  // Many categories: the four fixed ones in order, then the two biggest others (cafes 6 loses to shops 21 and restaurants 9).
  assert.deepEqual(keys([tile("history", 76), tile("cafes", 6), tile("pubs", 14), tile("shops", 21), tile("restaurants", 9), tile("walks", 3), tile("trees", 5)]),
    ["trees", "pubs", "walks", "history", "shops", "restaurants"]);
  // Ties keep the order given.
  assert.deepEqual(keys([tile("trees", 5), tile("pubs", 2), tile("walks", 1), tile("history", 1), tile("cafes", 4), tile("restaurants", 4), tile("shops", 4)]).slice(4),
    ["cafes", "restaurants"]);
  // A fixed tile with nothing to count is replaced by the next best category, so the grid stays full.
  assert.deepEqual(keys([tile("trees", 0), tile("pubs", 3), tile("walks", 0), tile("history", 2), tile("cafes", 1), tile("restaurants", 8), tile("shops", 5)]),
    ["pubs", "history", "restaurants", "shops"]);
  // One other category after the four fixed: five would be odd, so the last tile is dropped.
  assert.deepEqual(keys([tile("trees", 5), tile("pubs", 2), tile("walks", 1), tile("history", 1), tile("cafes", 4)]), ["trees", "pubs", "walks", "history"]);
  // Few or nothing: three fixed and nothing else drops to two; none gives none.
  assert.deepEqual(keys([tile("trees", 5), tile("pubs", 2), tile("history", 1)]), ["trees", "pubs"]);
  assert.deepEqual(keys([tile("pubs", 0), tile("history", 0)]), []);
  assert.deepEqual(keys([]), []);
  for (let mask = 0; mask < 128; mask++) {
    const all = ["trees", "pubs", "walks", "history", "cafes", "restaurants", "shops"].map((key, index) => tile(key, mask & (1 << index) ? index + 1 : 0));
    assert.equal(selectTownStatTiles(all).length % 2, 0, `mask ${mask} is even`);
  }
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
  assert.equal(named.length, 8, "the crowded layout keeps this many names and drops the rest");
  for (const t of towns) {
    const r = pillRect(t, spots[t.slug]);
    assert.ok(r.x >= 0 && r.x + r.w <= phoneView.width && r.y >= 0 && r.y + r.h <= phoneView.height, `${t.slug} stays in view`);
    for (const o of towns) if (o !== t && spots[t.slug].named) assert.equal(rectsClash(r, pillRect(o, spots[o.slug])), false, `${t.slug} overlaps ${o.slug}`);
  }
});

test("a badge pill sits on its town with the pill running right, then mirrors left at the screen edge", () => {
  const { placeTownBadgePills } = require("../js/towns.js");
  const roomy = placeTownBadgePills([pillTown("a", 100, 200, 100)], phoneView, pillOptions).a;
  assert.deepEqual([roomy.side, roomy.named], ["right", true]);
  assert.ok(Math.abs(roomy.x + 11 - 100) <= 2 && Math.abs(roomy.y + 17 - 200) <= 2, "the badge end of the pill is centred on the town");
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

test("two towns with near-identical anchors keep their badges visible and apart", () => {
  const { placeTownBadgePills } = require("../js/towns.js");
  const towns = [pillTown("a", 50, 300, 150), pillTown("b", 52, 301, 150)];
  const narrow = { x: 0, y: 0, width: 100, height: 600 }; // no room for a name, so both stay badge-only
  const spots = placeTownBadgePills(towns, narrow, { ...pillOptions, reach: 40 });
  const [ra, rb] = towns.map((t) => ({ x: spots[t.slug].x, y: spots[t.slug].y, w: spots[t.slug].named ? t.width : t.badgeWidth, h: t.height }));
  for (const r of [ra, rb]) assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= narrow.width && r.y + r.h <= narrow.height, "stays in view");
  assert.equal(rectsClash(ra, rb), false, "the two labels do not overlap");
});

test("badges that crowd a tiny view are still nudged apart, not stacked", () => {
  const { placeTownBadgePills } = require("../js/towns.js");
  const towns = [pillTown("a", 100, 100, 150), pillTown("b", 101, 100, 150), pillTown("c", 100, 102, 150)];
  const spots = placeTownBadgePills(towns, { x: 0, y: 0, width: 100, height: 600 }, { ...pillOptions, reach: 60 });
  const rects = towns.map((t) => ({ x: spots[t.slug].x, y: spots[t.slug].y, w: spots[t.slug].named ? t.width : t.badgeWidth, h: t.height }));
  for (let i = 0; i < rects.length; i += 1) for (let j = i + 1; j < rects.length; j += 1) assert.equal(rectsClash(rects[i], rects[j]), false);
});


test("town label hit: a point on a drawn label picks it, the grown 44px margin catches near misses, a neighbour's visible label wins, a miss is null", () => {
  const { townLabelAt } = require("../js/towns.js");
  const labels = [
    { slug: "epping", x: 100, y: 100, w: 90, h: 30 },
    { slug: "loughton", x: 200, y: 100, w: 90, h: 30 },
  ];
  assert.equal(townLabelAt(labels, 120, 115, 44).slug, "epping");
  // 30px tall label grown to 44: 7px above and below.
  assert.equal(townLabelAt(labels, 120, 94, 44).slug, "epping");
  assert.equal(townLabelAt(labels, 120, 90, 44), null);
  // A label already wider than 44 is not grown sideways.
  assert.equal(townLabelAt(labels, 195, 115, 44), null);
  // A narrow badge-only label grows to 44 wide, centred.
  const badge = [{ slug: "wanstead", x: 100, y: 100, w: 20, h: 34 }];
  assert.equal(townLabelAt(badge, 90, 117, 44).slug, "wanstead");
  assert.equal(townLabelAt(badge, 85, 117, 44), null);
  // The grown area of one label never steals a point on its neighbour's drawn rect.
  const near = [
    { slug: "a", x: 100, y: 100, w: 20, h: 34 },
    { slug: "b", x: 125, y: 100, w: 60, h: 34 },
  ];
  assert.equal(townLabelAt(near, 122, 117, 44).slug, "a");
  assert.equal(townLabelAt(near, 130, 117, 44).slug, "b");
  assert.equal(townLabelAt(near, 5000, 5000, 44), null);
  assert.equal(townLabelAt(null, 1, 1, 44), null);
});

test("the map camera frames the same area as before the ward-union borders", () => {
  // The extent of every town's camera frame as shipped before the Chingford, Woodford, Wanstead and Leytonstone ward unions.
  // Tighter drawn areas must not move it, or the Community map zoom baseline shifts.
  const frames = loadTowns().map((town) => town.cameraBounds || town.bounds);
  const extent = [
    Math.min(...frames.map((f) => f[0])),
    Math.min(...frames.map((f) => f[1])),
    Math.max(...frames.map((f) => f[2])),
    Math.max(...frames.map((f) => f[3])),
  ];
  const before = {
    chingford: [-0.030625, 51.612125, 0.030625, 51.650375],
    woodford: [-0.011778, 51.584375, 0.065625, 51.623375],
    wanstead: [0.005731, 51.558875, 0.055528, 51.584375],
  };
  for (const [slug, frame] of Object.entries(before)) {
    const town = loadTowns().find((t) => t.slug === slug);
    assert.deepEqual(town.cameraBounds || town.bounds, frame, `${slug} camera frame is unchanged`);
  }
  // Leytonstone's old frame, widened to take in its southern wards so its town page shows the whole town.
  const ley = loadTowns().find((t) => t.slug === "leytonstone");
  assert.deepEqual(ley.cameraBounds, [-0.013125, 51.549923, 0.032644, 51.583809]);
  assert.ok(ley.cameraBounds[0] <= ley.bounds[0] && ley.cameraBounds[1] <= ley.bounds[1] && ley.cameraBounds[2] >= ley.bounds[2] && ley.cameraBounds[3] >= ley.bounds[3], "Leytonstone's camera frame covers all of its bounds");
  assert.ok(extent.every(Number.isFinite));
});
