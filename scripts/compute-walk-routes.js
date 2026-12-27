#!/usr/bin/env node
"use strict";
// Computes the route and length of every walk in data/walks.json and writes them back:
//
//   node scripts/compute-walk-routes.js           # rewrite data/walks.json
//   node scripts/compute-walk-routes.js --check   # exit 1 if the file is not what this would write
//
// The route is the app's own walking route (js/routing.js: the road and path graph in
// data/local-roads.geojson and data/local-paths.geojson, snapped to the nearest path, shortest walk),
// run leg by leg between consecutive stops. The short connector from a stop to the nearest path or road is
// never drawn through a building (data/local-environment-buildings.geojson) or water (data/local-environment.geojson), as in the
// live navigation line, and a path that is mapped a few metres into a pond is moved along its shore (js/routing.js, "Water").
// The published route lines in data/walks-trails.json are kept as they are but for that last rule.
// Where a route has changed, run node scripts/name-walk-checkpoints.js and npm run sync:counts after it.
// Where the network offers no walk between two stops, that leg is NOT drawn: the route has a gap there
// (walk.routeGaps lists the route indices that start a new piece) and km counts the drawn pieces only. A walk
// with no walkable leg at all has no route and no km. Output is deterministic: fixed key order, 5-decimal
// coordinates, km to 2 decimals.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadAppRules } = require("./report/map-inventory.js");
const { WALKS_FILE, TRAILS_FILE, walkDistanceKm, serializeWalks, routePieces } = require("./lib/walks.js");
const { loadTowns, townForPoint } = require("./lib/towns.js");

const APP_ROOT = path.join(__dirname, "..");
const COORDINATE_DECIMALS = 5;
// How far a stop may be from the network and still be joined to it (js/routing.js default is 250).
const MAX_SNAP_METRES = 250;
// A walk that prefers forest paths may join them from further away (a town stop to the nearest forest track).
const PATH_SNAP_METRES = 600;

// Web Mercator, as the app projects the map: conformal, so "nearest" means nearest on the ground.
const toWorld = ([lon, lat]) => ({
  x: (lon * Math.PI) / 180,
  y: Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
});
const fromWorld = (point) => ({
  longitude: (point.x * 180) / Math.PI,
  latitude: ((2 * Math.atan(Math.exp(point.y)) - Math.PI / 2) * 180) / Math.PI,
});

/** True when `point` ({x, y}) is inside `ring` (an array of {x, y} world points). */
function pointInRing(ring, point) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const { x: xi, y: yi } = ring[i];
    const { x: xj, y: yj } = ring[j];
    if ((yi > point.y) !== (yj > point.y) && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True when the segment a-b properly crosses an edge of `ring`. */
function segmentCrossesRing(ring, a, b) {
  const orient = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const { x: cx, y: cy } = ring[j];
    const { x: dx, y: dy } = ring[i];
    const o1 = orient(a.x, a.y, b.x, b.y, cx, cy);
    const o2 = orient(a.x, a.y, b.x, b.y, dx, dy);
    const o3 = orient(cx, cy, dx, dy, a.x, a.y);
    const o4 = orient(cx, cy, dx, dy, b.x, b.y);
    if ((o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0)) return true;
  }
  return false;
}

// Grid cell size in world units (about 200 m at this latitude) for the building index.
const BUILDING_CELL = 5e-5;

/**
 * connectorBlocked(a, b) for js/routing.js findRoutePoints. It is the app's own rule: js/renderer.js routeConnectorBlocked
 * calls the same connectorBlockedByRings (js/routing.js), so a stop on or just outside its own house (within
 * ROUTE_OWN_BUILDING_METRES of a wall) leaves it exactly as in the app, and stored routes cannot drift from it. `geojson` is the buildings FeatureCollection; the buildings are
 * bbox-indexed on a grid so a lookup touches only the buildings near the connector.
 */
function makeConnectorBlocked(geojson) {
  const rings = [];
  const grid = new Map();
  for (const feature of (geojson && geojson.features) || []) {
    const geometry = feature.geometry;
    if (!geometry) continue;
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
    for (const polygon of polygons) {
      const points = polygon[0] && polygon[0].map((pair) => toWorld(pair));
      if (!points || points.length < 3) continue;
      const id = rings.length;
      rings.push(points.flatMap((p) => [p.x, p.y])); // the flat form connectorBlockedByRings (js/routing.js) takes
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      for (let cx = Math.floor(Math.min(...xs) / BUILDING_CELL); cx <= Math.floor(Math.max(...xs) / BUILDING_CELL); cx += 1) {
        for (let cy = Math.floor(Math.min(...ys) / BUILDING_CELL); cy <= Math.floor(Math.max(...ys) / BUILDING_CELL); cy += 1) {
          const key = `${cx},${cy}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(id);
        }
      }
    }
  }
  return function connectorBlocked(a, b) {
    const nearby = [];
    const seen = new Set();
    for (let cx = Math.floor(Math.min(a.x, b.x) / BUILDING_CELL); cx <= Math.floor(Math.max(a.x, b.x) / BUILDING_CELL); cx += 1) {
      for (let cy = Math.floor(Math.min(a.y, b.y) / BUILDING_CELL); cy <= Math.floor(Math.max(a.y, b.y) / BUILDING_CELL); cy += 1) {
        for (const id of grid.get(`${cx},${cy}`) || []) {
          if (seen.has(id)) continue;
          seen.add(id);
          nearby.push(rings[id]);
        }
      }
    }
    // World x is radians of longitude, so a metre is (pi / 180) / (111320 * cos(latitude)) of it.
    const metresToWorld = (Math.PI / 180) / (111320 * Math.cos(fromWorld(a).latitude * Math.PI / 180));
    return loadRouting().connectorBlockedByRings(nearby, a, b, metresToWorld);
  };
}

/** The outlines (each followed by its islands) of the areas of a GeoJSON document, as routeRoundWater (js/routing.js) takes them. */
function areaRings(features) {
  return features.flatMap(({ geometry }) => (geometry?.type === "Polygon" ? [geometry.coordinates] : geometry?.type === "MultiPolygon" ? geometry.coordinates : []))
    .map((polygon) => polygon.map((ring) => ring.flatMap((pair) => { const { x, y } = toWorld(pair); return [x, y]; })));
}

/**
 * The lakes that the 3D map has true to size (places-map/data/water.json: the smallest there, `r` in its units, are drawn larger than they are,
 * scripts/build-places-land.js), as GeoJSON features. The largest are relations in OpenStreetMap, and data/local-environment.geojson has few of those.
 */
function largeLakes(root = APP_ROOT) {
  const file = path.join(root, "places-map/data/water.json");
  if (!fs.existsSync(file)) return [];
  const lonLat = ([x, y]) => [x / 1000 / Math.cos((51.65 * Math.PI) / 180) + 0.035, 51.64 - y / 1000];
  return JSON.parse(fs.readFileSync(file, "utf8")).filter(({ n, r }) => r > (n ? 0.6 : 0.34))
    .map(({ n, o, h }) => ({ type: "Feature", properties: { name: n, natural: "water" }, geometry: { type: "Polygon", coordinates: [o, ...h].map((ring) => ring.map(lonLat)) } }));
}

/** One metre in world units at this latitude. */
const metresToWorldAt = (latitude) => (Math.PI / 180) / (111320 * Math.cos((latitude * Math.PI) / 180));

/**
 * A route ([lon, lat] points) taken along the shore where it is drawn a little way into one of `ponds`. The same array where it is nowhere.
 * One that goes over by one of `bridges` (flat lines) stays. `rule` is routeRoundWater's own, in metres (js/routing.js): the app's where there is none.
 */
function roundPonds(route, ponds, rule, bridges = []) {
  const { routeRoundWater, ...shore } = loadRouting();
  const { clear, touch = 0, ease = 0, deepest, longest } = rule || { clear: shore.ROUTE_SHORE_CLEAR_METRES, deepest: shore.ROUTE_SHORE_DEEPEST_METRES, longest: shore.ROUTE_SHORE_LONGEST };
  if (!route || route.length < 2) return route;
  const metre = metresToWorldAt(route[0][1]);
  const world = route.map(toWorld);
  const dry = routeRoundWater(world, ponds, { clear: clear * metre, touch: touch * metre, ease: ease * metre, deepest: deepest * metre, longest, bridges });
  if (dry.length === world.length && dry.every((p, i) => p.x === world[i].x && p.y === world[i].y)) return route;
  return dry.map((point) => { const { longitude, latitude } = fromWorld(point); return [round(longitude), round(latitude)]; });
}

let routing = null;
/** The app's routing module (js/routing.js is pure, so it loads into a bare context). */
function loadRouting() {
  if (!routing) {
    const context = vm.createContext({ console });
    vm.runInContext(fs.readFileSync(path.join(APP_ROOT, "js/routing.js"), "utf8"), context, { filename: "js/routing.js" });
    routing = vm.runInContext("({ buildRoutingGraph, findRoutePoints, connectorBlockedByRings, isRouteWater, isRouteBridge, routeRoundWater, ROUTE_SHORE_CLEAR_METRES, ROUTE_SHORE_DEEPEST_METRES, ROUTE_SHORE_LONGEST })", context);
  }
  return routing;
}

function lineSegments(geometry) {
  if (!geometry) return [];
  if (geometry.type === "LineString") return [geometry.coordinates];
  if (geometry.type === "MultiLineString") return geometry.coordinates;
  return [];
}

/** GeoJSON line features -> the feature shape js/routing.js builds a graph from. */
function toRoutingFeatures(geojson) {
  return (geojson.features || []).map((feature) => ({
    highway: (feature.properties || {}).highway,
    service: (feature.properties || {}).service,
    segments: lineSegments(feature.geometry).map((segment) => segment.map(toWorld)),
  }));
}

/** Builds the walking network from road and path GeoJSON documents. */
function buildNetwork(roadsGeojson, pathsGeojson) {
  const { distanceMetres } = loadAppRules();
  const distanceMetresFn = (lat1, lon1, lat2, lon2) => distanceMetres(lat1, lon1, lat2, lon2);
  const graph = loadRouting().buildRoutingGraph(
    toRoutingFeatures(roadsGeojson),
    toRoutingFeatures(pathsGeojson),
    fromWorld,
    distanceMetresFn,
  );
  return { graph, distanceMetresFn };
}

function loadNetwork(root = APP_ROOT) {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  const roads = read("data/local-roads.geojson");
  const paths = read("data/local-paths.geojson");
  // `pathsOnly` is the forest tracks and paths with no road in it: a walk that prefers them tries it first, leg by leg.
  const buildingsFile = path.join(root, "data/local-environment-buildings.geojson");
  const waterFile = path.join(root, "data/local-environment.geojson");
  const mapped = fs.existsSync(waterFile) ? JSON.parse(fs.readFileSync(waterFile, "utf8")).features.filter((f) => loadRouting().isRouteWater(f.properties)) : [];
  const water = [...mapped, ...largeLakes(root)];
  const buildings = fs.existsSync(buildingsFile) ? JSON.parse(fs.readFileSync(buildingsFile, "utf8")).features : [];
  const connectorBlocked = buildings.length || water.length ? makeConnectorBlocked({ features: [...buildings, ...water] }) : null;
  const ponds = areaRings(water.filter((f) => loadRouting().isRouteWater(f.properties, true)));
  const bridges = [...paths.features, ...roads.features].filter((f) => loadRouting().isRouteBridge(f.properties))
    .flatMap((f) => lineSegments(f.geometry).map((line) => line.flatMap((pair) => { const { x, y } = toWorld(pair); return [x, y]; })));
  return { ...buildNetwork(roads, paths), pathsOnly: buildNetwork({ features: [] }, paths).graph, towns: loadTowns(root), connectorBlocked, ponds, bridges };
}

const round = (value) => Number(value.toFixed(COORDINATE_DECIMALS));

/** The world point as it will be stored (5-decimal lon/lat), so a connector is judged where it is drawn, not where it was computed. */
function storedWorldPoint(point) {
  const { longitude, latitude } = fromWorld(point);
  return toWorld([round(longitude), round(latitude)]);
}

/**
 * The walk's route and length from its stops. Returns { route, routeGaps, km, routeNote }. A leg with no walk
 * on the network is left undrawn: the route jumps from the stop to the next stop and routeGaps holds the index
 * of the point after each jump. With no walkable leg at all route, routeGaps and km are undefined.
 */
function routeWalk(walk, network) {
  const { graph, distanceMetresFn, pathsOnly, connectorBlocked, ponds = [], bridges = [] } = network;
  const preferPaths = walk.routePreference === "forest-paths" && pathsOnly;
  let pathLegs = 0;
  const { findRoutePoints } = loadRouting();
  const route = [];
  const routeGaps = [];
  const storedBlocked = connectorBlocked ? (a, b) => connectorBlocked(storedWorldPoint(a), storedWorldPoint(b)) : null;
  // A loop has one more leg, back to the first stop.
  const stops = walk.loop ? [...walk.stops, walk.stops[0]] : walk.stops;
  for (let i = 1; i < stops.length; i += 1) {
    const from = [stops[i - 1].lon, stops[i - 1].lat];
    const to = [stops[i].lon, stops[i].lat];
    const options = { toLatLon: fromWorld, distanceMetresFn, maxSnapMetres: MAX_SNAP_METRES, connectorBlocked: storedBlocked };
    let points = preferPaths ? findRoutePoints(pathsOnly, toWorld(from), toWorld(to), { ...options, maxSnapMetres: PATH_SNAP_METRES }) : null;
    if (points) pathLegs += 1;
    else points = findRoutePoints(graph, toWorld(from), toWorld(to), options);
    if (points) {
      const leg = roundPonds(points.map((point) => {
        const { longitude, latitude } = fromWorld(point);
        return [round(longitude), round(latitude)];
      }), ponds, undefined, bridges);
      // The previous leg already ended on this stop.
      route.push(...(route.length ? leg.slice(1) : leg));
    } else {
      // No walk here: never draw a made-up line. The route starts a new piece at the next stop.
      if (!route.length) route.push([round(from[0]), round(from[1])]);
      route.push([round(to[0]), round(to[1])]);
      routeGaps.push(route.length - 1);
    }
  }
  const pieces = routePieces(route, routeGaps);
  if (!pieces.length) return { route: undefined, routeGaps: undefined, km: undefined, routeNote: undefined };
  return {
    route,
    routeGaps: routeGaps.length ? routeGaps : undefined,
    km: Number(pieces.reduce((sum, piece) => sum + walkDistanceKm(piece), 0).toFixed(2)),
    routeNote: preferPaths
      ? (pathLegs === stops.length - 1 ? "Follows forest paths and tracks between every stop."
        : pathLegs ? "Follows forest paths and tracks where they join the stops; the rest follows roads." : "No forest path joins these stops, so the route follows roads.")
      : undefined,
  };
}

/** Every town the walk passes through: its own town first, then the towns its stops and route enter, in order. */
function townsAlongRoute(towns, walk, route) {
  const order = [walk.town];
  const points = [...walk.stops.map((stop) => [stop.lon, stop.lat]), ...route];
  for (const [lon, lat] of points) {
    const town = townForPoint(towns, lon, lat);
    if (town && !order.includes(town.slug)) order.push(town.slug);
  }
  return order;
}

/** The walks document with every route, km and routeQuality recomputed. */
function computeWalkRoutes(doc, network) {
  return {
    ...doc,
    walks: doc.walks.map((walk) => {
      const { routeQuality: _oldQuality, routeGaps: _oldGaps, routeNote: _oldNote, towns: _oldTowns, km: _oldKm, route: _oldRoute, ...rest } = walk;
      const { route, routeGaps, km, routeNote } = routeWalk(walk, network);
      const towns = network.towns ? townsAlongRoute(network.towns, walk, route || []) : undefined;
      return { ...rest, ...(towns ? { towns } : {}), ...(routeNote ? { routeNote } : {}), ...(routeGaps ? { routeGaps } : {}), ...(km !== undefined ? { km } : {}), ...(route ? { route } : {}) };
    }),
  };
}

/** The trails file with its route lines off the water. Everything else in it is as published. */
function trailsRoundPonds(doc, { ponds, bridges }) {
  return { ...doc, walks: doc.walks.map((walk) => (walk.route ? { ...walk, route: roundPonds(walk.route, ponds, undefined, bridges) } : walk)) };
}

function main(argv) {
  const check = argv.includes("--check");
  const network = loadNetwork();
  const trails = path.join(APP_ROOT, TRAILS_FILE);
  const trailsText = fs.readFileSync(trails, "utf8");
  const nextTrails = `${JSON.stringify(trailsRoundPonds(JSON.parse(trailsText), network))}${trailsText.endsWith("\n") ? "\n" : ""}`;
  const file = path.join(APP_ROOT, WALKS_FILE);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const next = serializeWalks(computeWalkRoutes(doc, network));
  for (const walk of JSON.parse(next).walks) {
    console.log(`${walk.id}: ${walk.stops.length} stops, ${walk.route ? `${walk.km} km` : "no route"}${walk.routeGaps ? ` (${walk.routeGaps.length} leg${walk.routeGaps.length === 1 ? "" : "s"} undrawn)` : ""}`);
  }
  if (check) {
    if (fs.readFileSync(file, "utf8") !== next) {
      console.error(`${WALKS_FILE} is out of date: run node scripts/compute-walk-routes.js`);
      return 1;
    }
    if (trailsText !== nextTrails) {
      console.error(`${TRAILS_FILE} has a route line in the water: run node scripts/compute-walk-routes.js`);
      return 1;
    }
    return 0;
  }
  fs.writeFileSync(file, next);
  if (trailsText !== nextTrails) fs.writeFileSync(trails, nextTrails);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { toWorld, fromWorld, buildNetwork, loadNetwork, routeWalk, computeWalkRoutes, makeConnectorBlocked, areaRings, largeLakes, roundPonds, trailsRoundPonds, loadRouting, pointInRing, segmentCrossesRing, MAX_SNAP_METRES };
