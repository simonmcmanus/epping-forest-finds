"use strict";
// The 3D Places map ships as one generated file. These check the shipped product hangs together: the committed file is
// what the sources build, the pictures it asks for are there, and every town the app lists has land on it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const webpSize = require("../scripts/lib/webp-size.js");

const ROOT = path.join(__dirname, "..");
const { bundle, engine, layout, shapeFiles, OUTPUT, HOME_OUTPUT, SHAPE_FILES } = require("../scripts/build-places-map.js");

test("the committed 3D Places map is what its sources and the towns data build", async () => {
  assert.ok(fs.readFileSync(OUTPUT, "utf8") === (await bundle()), "out of date: run npm run build:places-map and commit js/places-map-3d.js");
});

test("the homepage's committed copy of the map is what the same sources build", async () => {
  assert.ok(fs.readFileSync(HOME_OUTPUT, "utf8") === (await bundle({ home: true })), "out of date: run npm run build:places-map and commit assets/home/forest-3d.js");
});

test("only the homepage's copy of the map can tell the story, so the app carries none of it", () => {
  const story = (file, name) => {
    const context = vm.createContext({ console });
    vm.runInContext(`${fs.readFileSync(file, "utf8")};globalThis.api = ${name};`, context);
    return [...context.api.STORY];
  };
  assert.deepEqual(story(OUTPUT, "PlacesMap3d"), []);
  assert.deepEqual(story(HOME_OUTPUT, "HomeForest3d"), ["look", "light", "walks", "stroll", "ways", "veterans", "sights", "herds", "far", "tag", "met", "stops", "signed", "cheer", "point", "streets", "station"]);
});

test("every picture the 3D Places map loads is served, and none is left over", () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(OUTPUT, "utf8")};globalThis.api = PlacesMap3d;`, context);
  const distant = new Set([...context.api.FACED].map((id) => `shaped/${id}.webp`));
  const pictures = fs.readdirSync(path.join(ROOT, "data/places-map"), { recursive: true }).filter((file) => {
    if (file === "shaped" || file.startsWith("shaped/")) return distant.has(file);
    return !["close", "ground", "edge", "far"].includes(file) && !/^(still|towns|waking)|(^|\/)local(\/|$)|^shapes($|[\\/])|^platforms(\/|$)|^(buildings|offline)\.json$/.test(file);
  });
  assert.deepEqual([...context.api.PICTURES].sort(), pictures.sort());
  // The shapes with faces in the bundle stand over the whole forest, so their sheets are present.
  // The painted pubs and churches of a raised town are not among them: nothing fetches or keeps them ahead of the town that has them.
  // A town's station platforms are fetched only with that town raised: one sheet for each entry of the table, none left over.
  const platforms = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/platforms.json"), "utf8"))).map((id) => `${id}.webp`);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, "data/places-map/platforms")).sort(), platforms.sort());
  // The trees over the still picture while it is on its way, which the app itself shows.
  assert.deepEqual(fs.readdirSync(path.join(ROOT, "data/places-map/waking")).sort(), ["dark.webp", "light.webp"]);
});

test("the app has a still picture of the forest, standing and as flat land, for each kind of screen in each theme, with every town in its place", () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(path.join(ROOT, "js/places-town-still.js"), "utf8")}\n${fs.readFileSync(path.join(ROOT, "js/places-map.js"), "utf8")};globalThis.stills = PLACES_MAP_STILLS;`, context);
  const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((town) => town.slug).sort();
  const all = ["forest", "land"].flatMap((of) => ["phone", "wide", "tall"].map((kind) => [`${of}-${kind}`, context.stills[of][kind]]));
  assert.deepEqual(fs.readdirSync(path.join(ROOT, "data/places-map/still")).filter((name) => !name.startsWith("town-")).sort(), all.flatMap(([name]) => [`${name}-dark.webp`, `${name}-light.webp`]).sort());
  for (const [name, still] of all) {
    assert.deepEqual(Object.keys(still.towns).sort(), towns, `${name}: run npm run picture:places-map`);
    for (const theme of ["light", "dark"]) assert.ok(still[theme].seed.length < 1000, `${name} ${theme}: ${still[theme].seed.length} characters of seed`);
  }
});

test("the app has a still picture of every town raised by itself, for a phone and a wider screen, by day and at night, with the town inside it", () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(path.join(ROOT, "js/places-town-still.js"), "utf8")}\n${fs.readFileSync(path.join(ROOT, "js/places-map.js"), "utf8")};globalThis.stills = PLACES_MAP_STILLS;`, context);
  const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((town) => town.slug).sort();
  assert.deepEqual(Object.keys(context.stills.town).sort(), towns, "run npm run picture:places-map -- town");
  const names = towns.flatMap((slug) => ["phone", "wide"].flatMap((kind) => ["light", "dark"].map((theme) => `town-${slug}-${kind}-${theme}.webp`)));
  assert.deepEqual(fs.readdirSync(path.join(ROOT, "data/places-map/still")).filter((name) => name.startsWith("town-")).sort(), names.sort());
  const bright = (tone) => [1, 3, 5].reduce((sum, i) => sum + parseInt(tone.slice(i, i + 2), 16), 0) / 3;
  for (const slug of towns) for (const kind of ["phone", "wide"]) {
    const [w, h, left, top, right, bottom, land, day, night] = context.stills.town[slug][kind];
    // Open country is all round it, so there is no edge to be seen.
    assert.ok(left > w * 0.05 && right < w * 0.95 && top > h * 0.05 && bottom < h * 0.95 && land >= top && land < bottom, `${slug} ${kind} lies inside its picture`);
    // The tone round it is that country's: a picture that ran off the screen it was drawn on would have a darker one.
    assert.ok(bright(day) > 200 && bright(night) > 45 && bright(night) < 100, `${slug} ${kind}: ${day} and ${night}`);
  }
});

test("each pub and church of a raised town has its two pictures, none is left over, and none is loaded ahead", async () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(OUTPUT, "utf8")};globalThis.api = PlacesMap3d;`, context);
  const { LOCALS } = await engine("monuments.js");
  const own = LOCALS.filter((place) => place.t && !place.fountain).map((place) => `${place.id}.webp`).sort();
  for (const size of ["local", "close/local"]) assert.deepEqual(fs.readdirSync(path.join(ROOT, "data/places-map", size)).sort(), own, size);
  assert.deepEqual([...context.api.PICTURES].filter((file) => file.includes("local/")), []);
});

test("every pub and church of a town is a place of the app's, one building to an address, and the whole forest has none of them", async () => {
  const { LOCALS, MARKS } = await engine("monuments.js");
  const pages = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, "data/business-slugs.json"), "utf8")).entries.map(({ slug }) => `/find/${slug}/`));
  /* a station's is a place of the app's map, and has no page of its own */
  const places = fs.readFileSync(path.join(ROOT, "data/boot-places.json"), "utf8");
  /* a library, hall or clubhouse has no page of its own: it opens its place on the app's map, or with no record there, its town */
  const record = (link) => places.includes(JSON.stringify(/^\/nearby#place=id:(.+)$/.exec(link)?.[1]));
  const townPage = (link) => /^\/places\/[a-z-]+\/$/.test(link);
  const opens = ({ id, k, link, fountain }) => fountain || pages.has(link) || ((k === "station" || k === "tower") && record(link)) || (/^(historic|library)-/.test(id) && (record(link) || townPage(link)));
  assert.deepEqual(LOCALS.filter((local) => !opens(local)).map(({ id }) => id), []);
  const all = [...MARKS, ...LOCALS];
  assert.equal(new Set(all.map(({ id }) => id)).size, all.length);
  const own = all.filter(({ link }) => !townPage(link));
  assert.equal(new Set(own.map(({ link }) => link)).size, own.length);
  for (const second of LOCALS.filter((place) => place.twin)) assert.ok(!second.t && LOCALS.some((place) => place.id === second.twin && place.t), second.id);
  const { towns } = await layout();
  assert.equal(towns.length, 12);
  const { buildWorld } = await engine("world.js");
  const W = buildWorld();
  assert.deepEqual(W.marks.map(({ id }) => id), MARKS.map(({ id }) => id), "the forest goes by the same buildings as before");
});

test("the pubs and churches of a raised town stand in their town, near their places, clear of each other and of the other buildings", async () => {
  const [{ buildWorld }, { inPoly }] = [await engine("world.js"), await engine("util.js")];
  const W = buildWorld();
  const painted = await engine("monuments.js");
  const shapes = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/shapes.json"), "utf8"))));
  const size = (mark) => webpSize(fs.readFileSync(path.join(ROOT, `data/places-map/${mark.pic}.webp`)));
  const [co, si] = [Math.cos(-0.3), Math.sin(-0.3)];
  // What each takes of the picture with its town in view: 0.38 of its full height (stature.js).
  const box = (mark, at) => {
    const high = mark.H * 0.38 * (mark.small ?? 1);
    const { width, height } = size(mark);
    const [X, Y] = [at[0] * co - at[1] * si, at[0] * si + at[1] * co];
    return [X - (high * width) / height / 2, Y - high, X + (high * width) / height / 2, Y];
  };
  const over = (a, b) => (Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))) / Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
  // Also the ones with no spot clear of the edge of their town's land (places-map-locals.test.js).
  // The drinking fountains have tests of their own (places-map-fountains.test.js).
  W.locals = W.locals.filter((mark) => !mark.fountain);
  assert.deepEqual(painted.STOOD.filter((mark) => !mark.fountain && !W.locals.some(({ id }) => id === mark.id)).map(({ id }) => id), [], "every one of them is on the map");
  const stand = [...W.marks.map((mark) => [mark, box(mark, mark.p)]), ...W.locals.map((mark) => [mark, box(mark, mark.stand)])];
  for (const mark of W.locals) {
    assert.ok(mark.H < 10.4, `${mark.id} is smaller than a church of the forest`);
    assert.ok(inPoly(...mark.stand, mark.town.poly), `${mark.id} is on its town's land`);
    assert.ok(Math.hypot(mark.stand[0] - mark.p[0], mark.stand[1] - mark.p[1]) < 6.5, `${mark.id} is near its place`);
    const mine = stand.find(([other]) => other === mark)[1];
    // One with a 3D shape stands on its real place, wherever that is: an overlap there is mended by its line in data/places-map/buildings.json.
    if (shapes.has(mark.id)) continue;
    for (const [other, its] of stand) if (other !== mark && !(other.local && shapes.has(other.id)) && other.town === mark.town) assert.ok(over(mine, its) < 0.2, `${mark.id} and ${other.id}: ${over(mine, its).toFixed(2)}`);
  }
});

test("the extra pubs and churches of a raised town are drawn smaller than the main ones, with the town in view and from near", async () => {
  const [{ buildWorld }, stature] = [await engine("world.js"), await engine("stature.js")];
  const W = buildWorld();
  // Surveyed meshes are sized by their actual architectural footprint and
  // measured-size policy, including tiny stairway entrances and long halls.
  // They have separate 11-zoom/station source tests rather than this nominal
  // picture-height invariant, which applies to ordinary unmeasured extras.
  const surveyed = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"))).buildings.filter(b=>b.surveyedSpot).map(b=>b.id));
  W.locals = W.locals.filter((mark) => !mark.fountain && !surveyed.has(mark.id));
  for (const mark of [...W.marks, ...W.locals]) {
    const { width, height } = webpSize(fs.readFileSync(path.join(ROOT, `data/places-map/${mark.pic}.webp`)));
    mark.W = (mark.H * width) / height;
  }
  // A phone and a laptop: pixels to a map unit with all of the forest in view, and with one town.
  for (const [far, town] of [[3.2, 7.8], [5.3, 21.5]]) {
    for (const times of [1, 2, 4, 8, 20, 40]) {
      const tall = (mark) => mark.H * stature.sized(mark, town * times, far, town);
      /* a town's station is as tall as a town's pub, or somewhat lower where it is very wide, never a toy beside them */
      for (const extra of W.locals.filter((mark) => mark.k === "station"))
        assert.ok(extra.H > 0.75 * stature.MAIN.station.high && extra.H <= stature.MAIN.pub.high * stature.EXTRA + 0.01, `${extra.id}: ${extra.H}`);
      for (const extra of W.locals.filter((mark) => mark.k !== "station" && mark.k !== "memorial" && mark.k !== "tower")) {
        const usual = W.marks.find((mark) => mark.id === (extra.k === "pub" ? "pub-kings-oak" : "church-loughton"));
        const share = tall(extra) / tall(usual);
        // Low, wide architectural ranges read through their whole frontage, not just their height.
        const lowWide = extra.id === "pub-walthamstow-cricket-and-lawntennis-club" || extra.id.startsWith("historic-woodford-broadway-");
        const visibleShare = lowWide ? share * Math.sqrt(extra.W / extra.H) : share;
        assert.ok(visibleShare > 0.4 && share < 0.75, `${extra.id} at ${times} times a town: ${share.toFixed(2)} of ${usual.id}`);
        for (const main of W.marks.filter((mark) => mark.k === extra.k && mark.t === extra.t))
          // by what each takes of the screen: a wide low one is lower than it is large
          assert.ok(tall(extra) * Math.sqrt(extra.W / extra.H) < tall(main) * Math.sqrt(main.W / main.H), `${extra.id} is as large as ${main.id} at ${times} times a town`);
      }
    }
  }
});

test("every town the app lists has land on the 3D Places map", () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(OUTPUT, "utf8")};globalThis.api = PlacesMap3d;`, context);
  const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((town) => town.slug);
  assert.deepEqual([...context.api.landed()].sort(), towns.sort());
});

test("the trees from close to have the layout of those that they take the place of, so none is cut through", () => {
  const [far, near] = ["", "close/"].map((size) => webpSize(fs.readFileSync(path.join(ROOT, `data/places-map/${size}trees.webp`))));
  assert.deepEqual([near.width, near.height], [far.width * 2, far.height * 2]);
});

test("a landmark is on the map once both its pictures are there and left out until then, and each opens a page the app has", async () => {
  const { LANDMARKS, MARKS } = await engine("monuments.js");
  const painted = ({ id }) => ["", "close/"].every((size) => fs.existsSync(path.join(ROOT, `data/places-map/${size}${id}.webp`)));
  assert.deepEqual(MARKS.map((mark) => mark.id), LANDMARKS.filter(painted).map((mark) => mark.id));
  const pages = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, "data/business-slugs.json"), "utf8")).entries.map(({ slug }) => `/find/${slug}/`));
  const places = fs.readFileSync(path.join(ROOT, "data/boot-places.json"), "utf8");
  const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((town) => town.slug);
  for (const { id, t, link } of LANDMARKS) {
    assert.ok(towns.includes(t), `${id} is in ${t}`);
    const place = /^\/nearby#place=id:(.+)$/.exec(link)?.[1];
    assert.ok(place ? places.includes(JSON.stringify(place)) : pages.has(link) || link === `/places/${t}/`, `${id} opens ${link}`);
  }
});

test("every town with a station has its name point to its own, and the trains go through every station there is", async () => {
  const { towns, stations, routes } = await layout();
  const own = Object.fromEntries(towns.map((town) => [town.slug, stations[town.station]?.[0] || null]));
  assert.deepEqual(own, {
    loughton: "Loughton", epping: "Epping", "buckhurst-hill": "Buckhurst Hill", "theydon-bois": "Theydon Bois", chingford: "Chingford", woodford: "Woodford",
    wanstead: "Wanstead", leytonstone: "Leytonstone", walthamstow: "Walthamstow Central", leyton: "Leyton", "waltham-abbey": null, "high-beach": null,
  });
  const lines = routes.map(({ p }) => Array.from({ length: p.length / 2 }, (_, i) => [p[i * 2], p[i * 2 + 1]]));
  const off = ([x, y], line) => Math.min(...line.slice(1).map((b, i) => {
    const [a, d] = [line[i], [b[0] - line[i][0], b[1] - line[i][1]]];
    const u = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
    return Math.hypot(a[0] + d[0] * u - x, a[1] + d[1] * u - y);
  }));
  for (const [name, ...at] of stations) assert.ok(Math.min(...lines.map((line) => off(at, line))) < 0.5, `${name} is on a line`);
  // The Overground by the marshes, from the west to the east.
  const barking = lines[routes.findIndex((route) => route.n === "barking")];
  const along = ["Blackhorse Road", "Walthamstow Queen’s Road", "Leyton Midland Road", "Leytonstone High Road"].map((wanted) => {
    const [, ...at] = stations.find(([name]) => name === wanted);
    assert.ok(off(at, barking) < 0.5, `${wanted} is on it`);
    return barking.reduce((best, p, i) => (Math.hypot(p[0] - at[0], p[1] - at[1]) < Math.hypot(barking[best][0] - at[0], barking[best][1] - at[1]) ? i : best), 0);
  });
  assert.deepEqual(along, [...along].sort((a, b) => a - b));
});

test("Leyton Midland Road rises with Leyton, and no station of Leyton or Leytonstone rises without the line under it", async () => {
  const { shapes } = await engine("shapes.js");
  const { stations, routes } = shapes();
  // A station rises with the town that it stands on, and the line under it with the town that has that stretch: where the two differ, a raised town
  // has platforms with no rails. Midland Road has a step of Leyton's border round it, wide enough to stay there when the outline is smoothed.
  assert.equal(stations.find((s) => s.n === "Leyton Midland Road").town?.slug, "leyton");
  const ours = ["leyton", "leytonstone"];
  const [asked, apart] = [new Set(), []];
  for (const s of stations) {
    for (const [line, d] of Object.entries(s.dist || {})) {
      const under = routes.find((r) => r.n === line).runs.filter((q) => d >= q.a && d <= q.b).map((q) => q.t?.slug);
      if (![s.town?.slug, ...under].some((slug) => ours.includes(slug))) continue;
      asked.add(s.n);
      if (!under.includes(s.town?.slug)) apart.push(`${s.n}, ${s.town?.slug}'s, on the ${line} line, ${under}'s there`);
    }
  }
  assert.deepEqual(apart, []);
  assert.deepEqual([...asked].sort(), ["Leyton", "Leyton Midland Road", "Leytonstone", "Leytonstone High Road"]);
});

test("a line is whole right to the edge of the land and gone a very short piece past it, at every edge of the map and of a town raised by itself", async () => {
  const [{ shapes }, { fades, leaving }, { inPoly }] = await Promise.all(["shapes.js", "ends.js", "util.js"].map(engine));
  const W = shapes();
  // Two lines that have become one by then leave the map at one place: five ends, at four places. The branch by Wanstead ends under the ground.
  fades(W, null, 0, 0);
  assert.equal(leaving(W).filter(([p], i, all) => !all.slice(0, i).some(([q]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1)).length, 4);
  // Each town's lines, and how often they leave its own land: not where one begins, at Epping and at Chingford.
  const cuts = { epping: 1, chingford: 1, "waltham-abbey": 0, "high-beach": 0 };
  for (const up of [null, ...W.towns]) {
    for (const close of [0, 1]) {
      fades(W, up, up ? 1 : 0, close);
      const ends = leaving(W);
      const where = `${up ? up.slug : "the map"}, ${close ? "near" : "far"}`;
      if (!up) assert.equal(ends.length, 5, where);
      else if (up.slug in cuts) assert.equal(ends.length, cuts[up.slug], where);
      const land = (p) => (up ? [up] : W.towns).some((t) => inPoly(...p, t.poly));
      for (const [gone, whole] of ends) {
        const past = Math.hypot(gone[0] - whole[0], gone[1] - whole[1]);
        assert.ok(past > 0.1 && past < 1, `${where}: gone ${past} past`);
        assert.ok(land(whole), `${where}: whole on the land at ${whole}`);
        // A line that runs along the edge of its town leaves it where its side goes over, before its middle does.
        const on = [(whole[0] * 4 - gone[0]) / 3, (whole[1] * 4 - gone[1]) / 3];
        assert.ok(land(on), `${where}: and before that at ${on}`);
        const along = up && up.slug === "leytonstone";
        if (!along) assert.ok(!land(gone), `${where}: stops short of the edge at ${whole}`);
      }
    }
  }
});

test("a carriage is whole until its nose is at the edge of the land, and fades evenly as it crosses it, at every end of a line and every size", async () => {
  const [{ shapes }, { fades, leaving, thereOf }] = await Promise.all(["shapes.js", "ends.js"].map(engine));
  const W = shapes();
  let seen = 0;
  for (const up of [null, ...W.towns]) {
    for (const close of [0, 1]) {
      fades(W, up, up ? 1 : 0, close);
      for (const [, edge] of leaving(W)) {
        // How far along which line the edge is, and which way it is off the land.
        for (const r of W.routes.filter((r) => r.trains)) {
          let d = 0, best = 1e9;
          for (const [step, span] of [[0.01, r.len], [0.0001, 0.02]]) for (let at = Math.max(0, d - span), to = span < r.len ? d + span : r.len; at <= to; at += step) { const [x, y] = W.where(r, at), off = Math.hypot(x - edge[0], y - edge[1]); if (off < best) [best, d] = [off, at]; }
          const way = [-1, 1].find((way) => thereOf(W, r, d + way * 2, 1) === 0 && thereOf(W, r, d - way * 2, 1) === 1);
          if (best > 0.02 || !way) continue;
          // Its own edge there, to a hair: two lines that are one there have each their own, a step apart at most.
          let [on, off] = [d - way * 2, d + way * 2];
          for (let i = 0; i < 30; i++) { const mid = (on + off) / 2; if (thereOf(W, r, mid, 1) > 1 / 1.3) on = mid; else off = mid; }
          assert.ok(Math.abs(on - d) < 0.1, `${r.n}: at the edge, ${on} and ${d}`);
          d = on;
          for (const long of [0.3, 1, 2]) {
            const at = (inside) => thereOf(W, r, d - way * inside * long, long);
            const where = `${up ? up.slug : "the map"} ${r.n} at ${d.toFixed(1)}, ${long} long`;
            for (const inside of [3, 1, 0.5, 0.31]) assert.ok(at(inside) > 0.99, `${where}: ${inside} inside ${at(inside)}`);
            for (const inside of [-1.01, -1.5]) assert.ok(at(inside) < 0.01, `${where}: ${inside} inside ${at(inside)}`);
            for (const share of [0.25, 0.5, 0.75]) assert.ok(Math.abs(at(0.3 - share * 1.3) - (1 - share)) < 0.03, `${where}: ${share} of the way ${at(0.3 - share * 1.3)}`);
          }
          seen++;
        }
      }
    }
  }
  assert.ok(seen > 30, `${seen} ends`);
});

test("a short stretch of a line that dips over a border and back stays with the town round it, the shortest dip first", async () => {
  const { mend } = await engine("shapes.js");
  const [here, there] = [{ slug: "here" }, { slug: "there" }];
  const run = (t, a, b) => ({ t, a, b, p: [[a, 0], [b, 0]] });
  // Joining round the last dip leaves nothing after the one before it.
  const runs = mend([run(here, 0, 10), run(there, 10, 11), run(here, 11, 21), run(there, 21, 22), run(here, 22, 32)]);
  assert.deepEqual(runs.map((s) => [s.t.slug, s.a, s.b]), [["here", 0, 32]]);
  assert.deepEqual(runs[0].p.map(([x]) => x), [0, 10, 11, 21, 22, 32]);
  // The shortest dip is joined first, so the stretch beyond it stays with this town and does not go to the one that it dipped into.
  const bay = mend([run(here, 0, 5), run(there, 5, 8), run(here, 8, 12), run(there, 12, 30)]);
  assert.deepEqual(bay.map((s) => [s.t.slug, s.a, s.b]), [["here", 0, 12], ["there", 12, 30]]);
  // Also where the shortest dip is not the first one along the line.
  const later = mend([run(there, 0, 18), run(here, 18, 22), run(there, 22, 25), run(here, 25, 30)]);
  assert.deepEqual(later.map((s) => [s.t.slug, s.a, s.b]), [["there", 0, 18], ["here", 18, 30]]);
});

test("a town that stands by itself shows the Overground along its land and at its stations", async () => {
  const [{ shapes }, { fades, thereOf }] = await Promise.all(["shapes.js", "ends.js"].map(engine));
  const W = shapes();
  // The Overground runs along the border of Leyton and Leytonstone, where a bad line end can take the whole of it away.
  const line = W.routes.find((r) => r.n === "barking");
  const stretches = line.runs.filter((s) => s.t);
  for (const town of ["walthamstow", "leyton", "leytonstone"]) assert.ok(stretches.some((s) => s.t.slug === town && s.b - s.a > 4), `the line is on ${town}`);
  const gone = [];
  // All of a town's stretch is there, but for the last map unit by each end of it.
  for (const s of stretches) {
    for (const close of [0, 1]) {
      fades(W, s.t, 1, close);
      const off = [];
      for (let d = s.a + 1; d <= s.b - 1; d += 0.25) if (thereOf(W, line, d, 1) < 0.99) off.push(d);
      if (off.length) gone.push(`track from ${off[0].toFixed(1)} to ${off.at(-1).toFixed(1)} on ${s.t.slug}, ${close ? "near" : "far"}`);
    }
  }
  // And it is there at each of its stations, also one by the end of a stretch.
  for (const station of W.stations.filter((s) => s.dist?.barking !== undefined)) {
    for (const close of [0, 1]) {
      fades(W, station.town, 1, close);
      if (thereOf(W, line, station.dist.barking, 1) < 0.99) gone.push(`${station.n} on ${station.town.slug}, ${close ? "near" : "far"}`);
    }
  }
  assert.deepEqual(gone, []);
});

test("a place is in the town whose outline goes round it, also right at a corner of that, and in none beside the land", async () => {
  const [{ shapes }, { inPoly }] = await Promise.all(["shapes.js", "util.js"].map(engine));
  const W = shapes();
  const places = W.towns.flatMap(({ poly }) => poly.flatMap(([x, y]) => [[0, 0], [1e-6, 0], [-1e-6, 0], [0, 1e-6], [0, -1e-6], [1, 0.5]].map(([a, b]) => [x + a, y + b])));
  for (let x = -66; x < 70; x += 1.3) for (let y = -90; y < 95; y += 1.7) places.push([x, y]);
  let [inside, other] = [0, 0];
  for (const p of places) {
    const town = W.towns.find(({ poly }) => inPoly(...p, poly));
    inside += town ? 1 : 0;
    other += W.townOf(p) === town ? 0 : 1;
  }
  assert.ok(inside > 5000 && inside < places.length - 3000, `${inside} of ${places.length} places are on the land`);
  assert.equal(other, 0, `${other} of ${places.length} places are in another town`);
});

test("every painted building has its own line in data/places-map/buildings.json, and that file names no other", async () => {
  const { LANDMARKS, LOCALS } = await engine("monuments.js");
  const painted = [...LANDMARKS, ...LOCALS.filter((place) => place.t)];
  const { buildings } = JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"));
  assert.deepEqual(buildings.map(({ id }) => id).sort(), painted.map(({ id }) => id).sort());
  for (const own of buildings) {
    for (const key of ["scale", "eastMetres", "northMetres"]) assert.ok(Number.isFinite(own[key]), `${own.id}: ${key}`);
    assert.ok(own.scale > 0, `${own.id}: scale`);
  }
});

test("a building is moved and resized as its line says, and a broken file or line leaves it as it was", async () => {
  const [{ buildWorld }, { adjust, parse }] = [await engine("world.js"), await engine("buildings.js")];
  const hall = (file) => {
    const W = buildWorld();
    adjust(W, parse(file));
    return W.marks.find(({ id }) => id === "lopping-hall");
  };
  const usual = hall(null);
  const moved = hall({ buildings: [{ id: "lopping-hall", scale: 2, eastMetres: 111.2, northMetres: -222.4 }] });
  assert.equal(moved.scale, 2);
  for (const at of ["p", "stand"]) {
    assert.ok(Math.abs(moved[at][0] - usual[at][0] - 1) < 1e-9 && Math.abs(moved[at][1] - usual[at][1] - 2) < 1e-9, at);
  }
  for (const file of [{}, { buildings: "no" }, { buildings: [null, { id: "lopping-hall", scale: -1, eastMetres: "5", northMetres: null }] }]) {
    const same = hall(file);
    assert.deepEqual([same.scale, same.p, same.stand], [1, usual.p, usual.stand]);
  }
});

test("the far-off trees before a moved landmark go, and no other town's", async () => {
  const [{ buildWorld }, { adjust, parse }] = [await engine("world.js"), await engine("buildings.js")];
  const trees = (file) => {
    const W = buildWorld();
    adjust(W, parse(file));
    return Object.fromEntries(W.towns.map((town) => [town.slug, town.sketch.trees.n]));
  };
  const usual = trees(null);
  const moved = trees({ buildings: [{ id: "lopping-hall", scale: 3 }] });
  assert.ok(moved.loughton < usual.loughton);
  assert.deepEqual({ ...moved, loughton: usual.loughton }, usual);
});

/* The pubs that stand as 3D shapes of their front, side and back pictures (scripts/build-pub-shapes.js). */
const SHAPES = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/shapes.json"), "utf8"));

test("every building with a 3D shape is a painted pub or church of a town, stands on the ground within its own picture, and has its sheet, with none left over", async () => {
  const { LOCALS, MARKS } = await engine("monuments.js");
  const painted = [...MARKS, ...LOCALS.filter((place) => place.t)].map((place) => place.id);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, "data/places-map/shaped")).sort(), Object.keys(SHAPES).map((id) => `${id}.webp`).sort());
  for (const [id, shape] of Object.entries(SHAPES)) {
    assert.ok(painted.includes(id), id);
    const corners = shape.faces.flatMap(([, ...all]) => Array.from({ length: all.length / 5 }, (_, i) => all.slice(i * 5, i * 5 + 5)));
    assert.equal(Math.min(...corners.map((c) => c[1])), 0, `${id} stands on the ground`);
    assert.ok(corners.every(([, y, , u, v]) => y <= 1.001 && u >= 0 && u <= 1 && v >= 0 && v <= 1), `${id}: every corner is on its sheet`);
    // Walls to the front and back and to both ends: it is a building, not a board.
    /* a pub is wide across its front, a church long from it */
    /* a station is pressed flat front to back, to stand clear of its line (scripts/lib/station-shape.js) */
    const least = id.startsWith("station-") ? 0.15 : 0.3;
    /* the obelisk is no building: a square shaft, far taller than it is wide */
    if (id === "obelisk") assert.ok(shape.wide === shape.deep && shape.wide > 0.2, `${id}: ${shape.wide} by ${shape.deep}`);
    else if (LOCALS.some((m) => m.id === id && m.k === "memorial") || id === "historic-epping-water-tower") assert.ok(Math.min(shape.wide, shape.deep) > 0.2, `${id}: narrow but solid model`);
    // Surveyed residential towers are taller and narrower than most pubs; the
    // footprint and height are independently checked by the tower tests.
    else if (LOCALS.some((m) => m.id === id && m.k === "tower")) assert.ok(Math.min(shape.wide, shape.deep) > 0.3, `${id}: slender but solid tower`);
    else assert.ok(Math.max(shape.wide, shape.deep) > 0.5 && Math.min(shape.wide, shape.deep) > least, `${id}: ${shape.wide} by ${shape.deep}`);
  }
});

test("a pub's front faces the road nearest it and runs along it, a yard's service road only where no road is near", async () => {
  const { facing } = await engine("heading.js");
  const way = (kind, ...p) => ({ kind, p });
  const off = (deg, want) => Math.abs(((deg - want + 540) % 360) - 180);
  // Down the map is south (0), and east is 90.
  assert.equal(off(facing([0, 0], [way(4, [-1, 0.2], [1, 0.2])]), 0), 0);
  assert.equal(off(facing([0, 0], [way(4, [-1, -0.2], [1, -0.2])]), 180), 0);
  assert.equal(off(facing([0, 0], [way(3, [0.2, -1], [0.2, 1])]), 90), 0);
  assert.equal(off(facing([0, 0], [way(3, [-0.2, 1], [-0.2, -1])]), -90), 0);
  // A nearer path or yard road does not turn it, while there is a road near.
  const road = way(4, [0.3, -1], [0.3, 1]);
  assert.equal(off(facing([0, 0], [way(6, [-1, 0.1], [1, 0.1]), way(5, [-1, -0.1], [1, -0.1]), road]), 90), 0);
  assert.equal(off(facing([0, 0], [way(5, [-1, -0.1], [1, -0.1]), way(4, [3, -1], [3, 1])]), 180), 0);
});

test("a pub with a 3D shape is turned further by its line in data/places-map/buildings.json, and a broken one turns nothing", async () => {
  const [{ buildWorld }, { adjust, parse }] = [await engine("world.js"), await engine("buildings.js")];
  const spin = (turnDegrees) => {
    const W = buildWorld();
    adjust(W, parse({ buildings: [{ id: "pub-the-bull-cm16", turnDegrees }] }));
    return W.locals.find(({ id }) => id === "pub-the-bull-cm16").spin;
  };
  assert.deepEqual([spin(180), spin(-90), spin("round"), spin(undefined)], [180, -90, 0, 0]);
});

test("a building bounces as its line in data/places-map/buildings.json says, as the main ones do where it says nothing or nonsense", async () => {
  const [{ buildWorld }, { adjust, parse }] = [await engine("world.js"), await engine("buildings.js")];
  const bounce = (value) => {
    const W = buildWorld();
    adjust(W, parse({ buildings: [{ id: "pub-the-bull-cm16", bounce: value }] }));
    return W.locals.find(({ id }) => id === "pub-the-bull-cm16").bounce;
  };
  assert.deepEqual([bounce(0), bounce(1), bounce(2), bounce(undefined), bounce("lots"), bounce(-1), bounce(50)], [0, 1, 2, 1, 1, 0, 3]);
});

test("The Bull at Theydon Bois is drawn the size of a main pub", async () => {
  const [{ buildWorld }, { adjust, parse }, { MAIN }] = [await engine("world.js"), await engine("buildings.js"), await engine("stature.js")];
  const W = buildWorld();
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  const bull = W.locals.find(({ id }) => id === "pub-the-bull-cm16");
  assert.ok(Math.abs(bull.H * bull.scale - MAIN.pub.high) < 0.1, `${bull.H * bull.scale} against ${MAIN.pub.high}`);
  assert.equal(bull.bounce, 1);
});

test("a pub with a 3D shape is drawn as its flat painting only where its line in data/places-map/buildings.json says shape false", async () => {
  const [{ buildWorld }, { adjust, parse }] = [await engine("world.js"), await engine("buildings.js")];
  const flat = (shape) => {
    const W = buildWorld();
    adjust(W, parse({ buildings: [{ id: "pub-the-bull-cm16", shape }] }));
    return W.locals.find(({ id }) => id === "pub-the-bull-cm16").flat;
  };
  assert.deepEqual([flat(false), flat(true), flat(undefined), flat("no")], [true, false, false, false]);
});

test("a building's sizes are data/places-map/buildings.json's own, then its line's, and a broken one changes nothing", async () => {
  const [{ buildWorld }, { adjust, parse }] = [await engine("world.js"), await engine("buildings.js")];
  const sizes = (file) => {
    const W = buildWorld();
    adjust(W, parse(file));
    return [W.locals.find(({ id }) => id === "pub-the-bull-cm16").sizes, W.marks.find(({ id }) => id === "lopping-hall").sizes];
  };
  const usual = { zoomedOut: 0.85, closeUp: 1.15, pointed: 1.25 };
  assert.deepEqual(sizes(null), [usual, usual]);
  assert.deepEqual(sizes({ sizes: { zoomedOut: "big", closeUp: -1 }, buildings: [] }), [usual, usual]);
  assert.deepEqual(sizes({ sizes: { closeUp: 1.5 }, buildings: [{ id: "pub-the-bull-cm16", sizes: { pointed: 1.1 } }] }),
    [{ ...usual, closeUp: 1.5, pointed: 1.1 }, { ...usual, closeUp: 1.5 }]);
});

test("where data/places-map/buildings.json does not arrive, buildings are drawn the sizes that file gives, which their places are settled for", async () => {
  const { SIZES } = await engine("stature.js");
  assert.deepEqual(SIZES, JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8")).sizes);
});

test("a station the owner has moved stays by where they moved it, not its old place", async () => {
  const [{ buildWorld }, { adjust, parse, realPlace }] = [await engine("world.js"), await engine("buildings.js")];
  const place = (file) => {
    const W = buildWorld();
    adjust(W, parse(file));
    return realPlace(W.marks.find(({ id }) => id === "station-loughton"));
  };
  const [was, moved] = [place(null), place({ buildings: [{ id: "station-loughton", eastMetres: 111.2, northMetres: -222.4 }] })];
  assert.ok(Math.abs(moved[0] - was[0] - 1) < 1e-9 && Math.abs(moved[1] - was[1] - 2) < 1e-9, `${moved} from ${was}`);
});

test("the pubs painted from three sides stand as 3D shapes, smaller than the main ones", async () => {
  const [{ buildWorld }, { adjust, parse }] = [await engine("world.js"), await engine("buildings.js")];
  const W = buildWorld();
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  const ids = ["gravity-well-taproom", "plume-of-feathers", "queen-victoria", "royal-forest", "royal-oak-ig8", "the-cricketers", "the-foresters-arms", "the-owl", "theydon-oak", "victoria-tavern", "horse-and-well",
    "gardeners-arms", "garnon-bushes", "hair-of-the-dog", "the-loughton-club", "lokkum-of-woodford", "monkhams", "the-george", "woodford-wells-club",
    "bald-faced-stag", "carpenters-arms", "gunmakers-arms", "the-horseshoes", "the-plough-e4", "warren-wood", "woodbine-inn", "the-three-colts"];
  for (const id of ids.map((name) => `pub-${name}`)) {
    assert.ok(SHAPES[id], `${id} has no shape`);
    const pub = W.locals.find((local) => local.id === id);
    if(id==="pub-gravity-well-taproom") assert.equal(pub.flat,true,"actual railway arch remains a true-site flat fallback, not a fictitious standalone building");
    else assert.equal(pub.flat,false,id);
    assert.ok(pub.scale>0&&Number.isFinite(pub.bounce),id);
  }
});

test("the King's Oak, the pub of the whole forest, stands as a 3D shape where its painting does", async () => {
  const { MARKS } = await engine("monuments.js");
  assert.ok(MARKS.some(({ id }) => id === "pub-kings-oak"));
  assert.ok(SHAPES["pub-kings-oak"], "it has no shape");
});

test("the map's script carries the faces of the buildings that stand in 3D over the whole forest, and of no other, in the app and on the homepage", async () => {
  const { MARKS, standsOverForest } = await engine("monuments.js");
  const over = MARKS.filter((m) => standsOverForest(m) && SHAPES[m.id]).map((m) => m.id);
  assert.ok(over.includes("station-loughton"), `${over}`);
  for (const [file, name] of [[OUTPUT, "PlacesMap3d"], [HOME_OUTPUT, "HomeForest3d"]]) {
    const context = vm.createContext({ console });
    vm.runInContext(`${fs.readFileSync(file, "utf8")};globalThis.api = ${name};`, context);
    assert.deepEqual([...context.api.FACED].sort(), [...over].sort(), path.relative(ROOT, file));
  }
});

test("each town's 3D buildings have their faces in a file of its own, as places-map/data/shapes.json has them, and none is left over", async () => {
  const built = await shapeFiles();
  const committed = fs.existsSync(SHAPE_FILES) ? fs.readdirSync(SHAPE_FILES) : [];
  assert.deepEqual(committed.sort(), Object.keys(built).sort(), "run npm run build:places-map and commit data/places-map/shapes/");
  for (const file of committed) assert.ok(fs.readFileSync(path.join(SHAPE_FILES, file), "utf8") === built[file], `${file} is out of date: run npm run build:places-map`);
  const { LOCALS, MARKS } = await engine("monuments.js");
  const found = committed.flatMap((file) => Object.entries(JSON.parse(built[file])).map(([id, faces]) => {
    assert.equal(file, `${[...MARKS, ...LOCALS].find((m) => m.id === id).t}.json`, id);
    return [id, faces];
  }));
  const { standsOverForest } = await engine("monuments.js");
  const kept = new Set(MARKS.filter(standsOverForest).map((m) => m.id));
  assert.deepEqual(Object.fromEntries(found), Object.fromEntries(Object.entries(SHAPES).filter(([id]) => !kept.has(id)).map(([id, shape]) => [id, shape.faces])));
});

test("every building stands for its place, but for those whose real place is past the edge of the land", async () => {
  const [{ buildWorld }, { adjust, parse }] = [await engine("world.js"), await engine("buildings.js")];
  const W = buildWorld();
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  /* a station stands by its line, so one far from it does not stand for its mapped place: the app's pin marks that */
  assert.deepEqual([...W.marks, ...W.locals].filter((m) => m.off && m.k !== "station").map((m) => m.id).sort(),
    []);
});

test("a station that has come up stays until the view is some way further off than where it came, so a pinch there does not swap it to and fro", async () => {
  const { stationNear } = await engine("stature.js");
  const from = 100;
  const seen = [];
  let shown = false;
  for (const ppu of [90, 99, 100, 99, 101, 99, 95, 93, 92, 95, 99, 100]) seen.push((shown = stationNear(shown, ppu, from)));
  assert.deepEqual(seen, [false, false, true, true, true, true, true, true, false, false, false, true]);
});

test("war memorials, statues and obelisks are local landmarks, not oversized buildings", async () => {
  const { buildWorld } = await engine("world.js");
  const W = buildWorld();
  const shapes = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/shapes.json"), "utf8"));
  const memorials = W.locals.filter((m) => m.k === "memorial");
  assert.equal(memorials.length, 20);
  for (const m of memorials) {
    assert.ok(m.H > 0 && m.H <= 2.5, m.id);
    assert.ok(shapes[m.id]?.faces?.length > 3, m.id);
    assert.ok(m.link.startsWith("/nearby#place=id:"), m.id);
  }
});

test("All Saints churches keep 3D during close browsing and a clicked place keeps its panel", async () => {
  const { MARKS, mainShapeWanted } = await engine("monuments.js");
  for (const id of ["church-all-saints", "church-chingford"]) {
    const m = MARKS.find((mark) => mark.id === id);
    assert.ok(SHAPES[id] && m.link.startsWith("/find/"));
    assert.ok(mainShapeWanted(m, null, true, null, false), id);
    assert.ok(mainShapeWanted(m, null, false, m, false), id);
    assert.ok(!mainShapeWanted(m, null, true, m, true), "Nearby still dives");
    assert.ok(!mainShapeWanted(m, null, false, null, false), "far-off overview remains a painting");
  }
});

test("each far derivative keeps the normal and close originals, matches their aspect and is actually smaller", () => {
  const root = path.join(ROOT, "data/places-map");
  const sha = (bytes) => require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  const records = require("../places-map/data/far-pictures.json");
  const names = fs.readdirSync(path.join(root, "far")).filter((name) => name.endsWith(".webp"));
  assert.deepEqual(names.sort(), Object.keys(records).sort());
  // Source edits should never leave outdated distant artwork on the map.
  for (const name of names) {
    assert.deepEqual(records[name], {
      normal: sha(fs.readFileSync(path.join(root, name))),
      close: sha(fs.readFileSync(path.join(root, "close", name))),
      far: sha(fs.readFileSync(path.join(root, "far", name))),
    }, `${name}: run python3 scripts/build-far-pictures.py and npm run build:places-map`);
  }
  for (const name of fs.readdirSync(path.join(root, "far")).filter((name) => name.endsWith(".webp"))) {
    const far = fs.readFileSync(path.join(root, "far", name));
    const normal = fs.readFileSync(path.join(root, name));
    assert.ok(fs.existsSync(path.join(root, "close", name)), name);
    const a = webpSize(far); const b = webpSize(normal);
    assert.ok(a.height <= 256 && a.height < b.height, name);
    assert.ok(Math.abs(a.width / a.height - b.width / b.height) <= 1 / a.height, name);
    assert.ok(far.length < normal.length, name);
  }
});
