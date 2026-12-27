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
// never drawn through a building (data/local-environment-buildings.geojson), as in the live navigation line.
// Where the network offers no walk between two stops, that leg is NOT drawn: the route has a gap there
// (walk.routeGaps lists the route indices that start a new piece) and km counts the drawn pieces only. A walk
// with no walkable leg at all has no route and no km. Output is deterministic: fixed key order, 5-decimal
// coordinates, km to 2 decimals.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadAppRules } = require("./report/map-inventory.js");
const { WALKS_FILE, walkDistanceKm, serializeWalks, routePieces } = require("./lib/walks.js");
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

let routing = null;
/** The app's routing module (js/routing.js is pure, so it loads into a bare context). */
function loadRouting() {
  if (!routing) {
    const context = vm.createContext({ console });
    vm.runInContext(fs.readFileSync(path.join(APP_ROOT, "js/routing.js"), "utf8"), context, { filename: "js/routing.js" });
    routing = vm.runInContext("({ buildRoutingGraph, findRoutePoints, connectorBlockedByRings })", context);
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
  const connectorBlocked = fs.existsSync(buildingsFile) ? makeConnectorBlocked(JSON.parse(fs.readFileSync(buildingsFile, "utf8"))) : null;
  return { ...buildNetwork(roads, paths), pathsOnly: buildNetwork({ features: [] }, paths).graph, towns: loadTowns(root), connectorBlocked };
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
  const { graph, distanceMetresFn, pathsOnly, connectorBlocked } = network;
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
      const leg = points.map((point) => {
        const { longitude, latitude } = fromWorld(point);
        return [round(longitude), round(latitude)];
      });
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

function main(argv) {
  const check = argv.includes("--check");
  const file = path.join(APP_ROOT, WALKS_FILE);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const next = serializeWalks(computeWalkRoutes(doc, loadNetwork()));
  for (const walk of JSON.parse(next).walks) {
    console.log(`${walk.id}: ${walk.stops.length} stops, ${walk.route ? `${walk.km} km` : "no route"}${walk.routeGaps ? ` (${walk.routeGaps.length} leg${walk.routeGaps.length === 1 ? "" : "s"} undrawn)` : ""}`);
  }
  if (check) {
    if (fs.readFileSync(file, "utf8") !== next) {
      console.error(`${WALKS_FILE} is out of date: run node scripts/compute-walk-routes.js`);
      return 1;
    }
    return 0;
  }
  fs.writeFileSync(file, next);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { toWorld, fromWorld, buildNetwork, loadNetwork, routeWalk, computeWalkRoutes, makeConnectorBlocked, pointInRing, segmentCrossesRing, MAX_SNAP_METRES };
