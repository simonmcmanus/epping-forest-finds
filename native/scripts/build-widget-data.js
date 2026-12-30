#!/usr/bin/env node
"use strict";
// Builds what the iPhone "Around you" widget reads (spec/spec-native.md "iPhone widgets"): widget-data.json, the tree tiles and the
// pictures they name, into native/ios/App/EFFWidgets/Generated/ and, the same files, into native/android/core-assets/forest/ (both gitignored;
// `npm run sync:www` runs this). The app's own rules decide what a
// thing is called, filed under, drawn as and keyed by, so the widget cannot disagree with the app. Same input, same bytes.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(ROOT, "native", "ios", "App", "EFFWidgets", "Generated");
// An assets folder, so what is in it sits under forest/ in the APK of any Android module that adds core-assets.
const ANDROID_OUT = path.join(ROOT, "native", "android", "core-assets", "forest");
const { buildBootPlaces } = require("../../scripts/generate-boot-places.js");
const { loadMapReach } = require("../../scripts/lib/map-reach.js");
const { townForPoint, townTagline } = require("../../js/towns.js");

const TOWN_BORDER_TOLERANCE_METRES = 15;
// A story is used whole or not at all: cutting one could drop the words that say it is only a legend.
const STORY_MAX_CHARACTERS = 220;

function loadAppRules() {
  // js/inspector.js (placeTitle) wires a click listener as it loads.
  const context = { console, URLSearchParams, projectLonLat: () => null, window: { addEventListener() {}, location: { pathname: "/" } }, document: { addEventListener() {} } };
  vm.createContext(context);
  for (const file of ["js/categories.js", "js/normalize.js", "js/router-rules.js", "js/inspector.js", "js/town-trees.js", "js/walks.js",
    "js/walk-checkpoints.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
  }
  return vm.runInContext(`({ FILTER_SUBFILTERS, matchesPlaceFilter, iconPath, placeLabelFilterKey, placeIconSlug, filterKindIconSlug, placeTitle, placeHashKey,
    treeVisitKey, treeHashKey, treeDisplayName, treeTagLabel, treeSpeciesIconPath, extractWaterFeatures, waterHashKey, routeParam,
    TREE_SPECIES_ICON_TOKENS, TOWN_TREE_SPECIES_ICONS, distanceMetres, walkingDistanceToMetres, isUsableWalk, walkLengthKm, checkpointsFor, checkpointEarnsCoin, walkCoinCheckpoints, checkpointTitleText, ICON_PATHS,
    PLACE_FILTER_PRIORITY, PLACE_FILTER_TOPIC_PRIORITY, PLACE_FILTER_FALLBACK_PRIORITY, LANDMARK_TAG_ICONS })`, context);
}

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
const round6 = (value) => Math.round(value * 1e6) / 1e6;
const lonLat = ([lon, lat]) => [round6(lon), round6(lat)];

// Douglas-Peucker, in metres.
function simplify(ring, tolerance) {
  const scale = Math.cos((ring[0][1] * Math.PI) / 180);
  const points = ring.map(([lon, lat]) => [lon * 111320 * scale, lat * 111320]);
  const keep = new Set([0, ring.length - 1]);
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [x1, y1] = points[a];
    const dx = points[b][0] - x1;
    const dy = points[b][1] - y1;
    let worst = 0;
    let index = -1;
    for (let i = a + 1; i < b; i += 1) {
      const t = dx || dy ? Math.max(0, Math.min(1, ((points[i][0] - x1) * dx + (points[i][1] - y1) * dy) / (dx * dx + dy * dy))) : 0;
      const d = Math.hypot(points[i][0] - x1 - t * dx, points[i][1] - y1 - t * dy);
      if (d > worst) { worst = d; index = i; }
    }
    if (worst > tolerance) {
      keep.add(index);
      stack.push([a, index], [index, b]);
    }
  }
  return ring.filter((_, i) => keep.has(i)).map(lonLat);
}

function shortStory(place) {
  const text = String((place.plaqueDetails && place.plaqueDetails.inscription) || place.folkloreSummary || "").trim();
  return text && text.length <= STORY_MAX_CHARACTERS ? text : "";
}

// A build into another folder writes the Android copy only where one is named.
function build({ out = OUT, androidOut = out === OUT ? ANDROID_OUT : null } = {}) {
  const rules = loadAppRules();
  const withinReach = loadMapReach(ROOT);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, "icons"), { recursive: true });

  const copied = new Set();
  const picture = (name, source) => {
    const file = `icons/${name}.png`;
    if (!copied.has(file)) {
      fs.copyFileSync(path.join(ROOT, source), path.join(out, file));
      copied.add(file);
    }
    return file;
  };
  const icon = (slug) => picture(slug, rules.iconPath(slug));
  const iconSlugForPath = new Map(Object.entries(rules.ICON_PATHS).map(([slug, file]) => [file, slug]));
  for (const subfilter of rules.FILTER_SUBFILTERS) icon(subfilter.icon);
  // The lock screen's nearby card (js/nearby-lockscreen.js) names a picture for any place the app has, including ones
  // outside this file and ones that arrive with later data, so every picture a place can be given goes in.
  const placeFilterKeys = [...rules.FILTER_SUBFILTERS.map((subfilter) => subfilter.key), ...rules.PLACE_FILTER_PRIORITY,
    ...rules.PLACE_FILTER_TOPIC_PRIORITY, ...rules.PLACE_FILTER_FALLBACK_PRIORITY];
  for (const slug of [...placeFilterKeys.map(rules.filterKindIconSlug), ...rules.LANDMARK_TAG_ICONS.map(([, slug]) => slug)]) {
    if (slug && rules.iconPath(slug)) icon(slug);
  }
  icon("walking-large");
  // A picked place (the destination states) is drawn with whatever picture the app names for it (js/watch-destination.js watchIconKey).
  for (const slug of ["tree", "pin", "cow", "ponds", "waymarked", "road", "railway", ...rules.TOWN_TREE_SPECIES_ICONS.map(([, slug]) => slug)]) icon(slug);
  for (const { tokens } of rules.TREE_SPECIES_ICON_TOKENS) {
    const src = rules.treeSpeciesIconPath(tokens[0]);
    const slug = src && Object.keys(rules.ICON_PATHS).find((key) => rules.ICON_PATHS[key] === src);
    if (slug) icon(slug);
  }
  picture("stories", "data/icons/stories.png");
  picture("walk-start", "data/icons/walk-start.png");
  picture("coin", "data/icons/coin/coin-front-64.png");
  // The level coins the reader's wallet shows (the rank's front, COMMUNITY_RANKS in js/community.js).
  for (const id of ["seedling", "sapling", "woodward", "warden", "verderer", "conservator", "master-of-the-forest"]) {
    picture(`level-${id}`, `data/icons/coin/levels/${id}-front-128.png`);
  }

  const link = (param, value) => `/nearby#${rules.routeParam(param, value)}`;
  const items = [];
  const add = (item) => {
    if (withinReach(item.lon, item.lat)) items.push(item);
  };

  const lineOfStation = new Map(readJson("data/station-lines.json").lines.flatMap((line) => line.stations.map((station) => [station.id, line.name])));

  // The chips a place can be listed under; the rest are trees and live layers.
  const placeChips = rules.FILTER_SUBFILTERS.map((subfilter) => subfilter.key).filter((key) => !["trees", "walks", "cows", "events"].includes(key));

  for (const place of buildBootPlaces(ROOT).places) {
    // Gates, benches and the like are not listed, but can be picked.
    const own = rules.placeIconSlug(place);
    if (own) icon(own);
    const filter = rules.placeLabelFilterKey(place);
    if (!filter) continue;
    const key = rules.placeHashKey(place);
    const story = shortStory(place);
    // The app lists a place under every chip it matches, not only the one it is named after.
    const also = placeChips.filter((chip) => chip !== filter && rules.matchesPlaceFilter(place, chip));
    add({
      key, kind: "place", name: rules.placeTitle(place), lat: round6(place.latitude), lon: round6(place.longitude), filter,
      ...(also.length ? { also } : {}),
      icon: icon(rules.placeIconSlug(place) || rules.filterKindIconSlug(filter)), path: link("place", key),
      ...(story ? { story } : {}),
      ...(filter === "underground" || filter === "national_rail" ? { station: true } : {}),
      ...(lineOfStation.has(place.id) ? { line: lineOfStation.get(place.id) } : {}),
    });
  }

  for (const water of rules.extractWaterFeatures(readJson("data/local-environment.geojson").features)) {
    const key = rules.waterHashKey(water);
    add({ key, kind: "place", name: water.name, lat: round6(water.latitude), lon: round6(water.longitude), filter: "ponds_streams", icon: icon("ponds"), path: link("water", key) });
  }

  // Trees go in tiles of 0.01 degrees, so the widget (about 30 MB of memory) only reads the ones around the reader.
  const townDoc = readJson("data/towns.json");
  const cells = new Map();
  const treeTowns = Object.fromEntries(townDoc.towns.map((town) => [town.slug, []]));
  for (const chunk of readJson("data/trees/index.json").chunks) {
    for (const tree of readJson(chunk.url.replace(/^\.?\//, "")).trees) {
      const at = tree.location && tree.location.wgs84;
      if (!at || !(Number(at.latitude) || Number(at.longitude))) continue;
      const lat = round6(Number(at.latitude));
      const lon = round6(Number(at.longitude));
      if (!withinReach(lon, lat)) continue;
      const species = rules.treeSpeciesIconPath(tree.commonName, tree.latinName);
      const tag = rules.treeTagLabel(tree);
      const cell = `${Math.floor(lat * 100)}_${Math.floor(lon * 100)}`;
      if (!cells.has(cell)) cells.set(cell, []);
      cells.get(cell).push({
        key: rules.treeVisitKey(tree), kind: "tree", name: rules.treeDisplayName(tree), lat, lon,
        filter: "trees", icon: icon(species ? iconSlugForPath.get(species) : "tree"), path: link("tree", rules.treeHashKey(tree)),
        ...(/^\d+$/.test(tag || "") ? { tag: Number(tag) } : {}),
      });
      const town = townForPoint(townDoc.towns, lon, lat);
      if (town) treeTowns[town.slug].push(Number(tree.recordNumber));
    }
  }
  for (const numbers of Object.values(treeTowns)) numbers.sort((a, b) => a - b);
  const treeCells = [...cells.keys()].sort();
  fs.mkdirSync(path.join(out, "trees"));
  let trees = 0;
  let largestTileBytes = 0;
  for (const cell of treeCells) {
    const tile = JSON.stringify({ items: cells.get(cell) });
    fs.writeFileSync(path.join(out, "trees", `${cell}.json`), tile);
    trees += cells.get(cell).length;
    largestTileBytes = Math.max(largestTileBytes, Buffer.byteLength(tile));
  }

  const towns = townDoc.towns.map((town) => ({
    slug: town.slug,
    name: town.name,
    // The same one line the app shows under a town's name (js/towns.js townTagline).
    tagline: townTagline(town),
    polygons: [simplify(town.border, TOWN_BORDER_TOLERANCE_METRES)],
    badge: picture(`town-${town.slug}-badge`, `data/icons/town-${town.slug}-badge-192.png`),
  }));

  // Already simplified from data/epping-forest-land.geojson (scripts/generate-forest-outline.js), as flat lon,lat runs.
  const forest = {
    polygons: readJson("data/forest-outline.json").polygons.map((flat) => Array.from({ length: flat.length / 2 }, (_, i) => lonLat([flat[i * 2], flat[i * 2 + 1]]))),
  };

  const checkpoints = readJson("data/walk-checkpoints.json");
  const pace = rules.walkingDistanceToMetres(1);
  const walks = ["data/walks.json", "data/walks-trails.json"]
    .flatMap((file) => readJson(file).walks)
    .filter((walk) => rules.isUsableWalk(walk))
    .flatMap((walk) => {
      // A trail has only the length its source states; with none there is no card to draw.
      const km = walk.routeKind ? (walk.km > 0 ? walk.km : 0) : rules.walkLengthKm(walk, rules.distanceMetres);
      if (!(km > 0)) return [];
      const badge = rules.iconPath(walk.icon);
      const paying = rules.walkCoinCheckpoints(walk, rules.checkpointsFor(walk.id, checkpoints)).filter(rules.checkpointEarnsCoin);
      return [{
        id: walk.id, title: walk.title, town: walk.town, km, minutes: Math.max(1, Math.round((km * 1000) / pace)),
        coins: paying.length,
        badge: badge && badge.includes("/walk-badges/") ? picture(walk.icon, badge.replace(/\.png$/, "-96.png")) : icon("walking-large"),
        path: `/walks/${encodeURIComponent(walk.id)}`,
        stops: walk.stops.map((stop) => ({ name: stop.name, lat: round6(stop.lat), lon: round6(stop.lon) })),
        checkpoints: paying.map((cp) => ({ name: cp.feature.name ? rules.checkpointTitleText(cp) : walk.stops.find((stop) => stop.tree === cp.feature.recordNumber).name, lat: round6(cp.lat), lon: round6(cp.lon), key: `tree:r${cp.feature.recordNumber}` })),
      }];
    });

  const json = JSON.stringify({ schema: 1, towns, forest, items, treeCells, treeTowns, walks });
  fs.writeFileSync(path.join(out, "widget-data.json"), json);
  if (androidOut) {
    fs.rmSync(androidOut, { recursive: true, force: true });
    fs.cpSync(out, androidOut, { recursive: true });
  }
  return { out, items: items.length, trees, cells: treeCells.length, largestTileBytes, towns: towns.length, walks: walks.length, icons: copied.size, bytes: Buffer.byteLength(json) };
}

if (require.main === module) console.log(build());

module.exports = { build, OUT };
