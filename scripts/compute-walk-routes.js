#!/usr/bin/env node
"use strict";
// Computes the route and length of every walk in data/walks.json and writes them back:
//
//   node scripts/compute-walk-routes.js           # rewrite data/walks.json
//   node scripts/compute-walk-routes.js --check   # exit 1 if the file is not what this would write
//
// The route is the app's own walking route (js/routing.js: the road and path graph in
// data/local-roads.geojson and data/local-paths.geojson, snapped to the nearest path, shortest walk),
// run leg by leg between consecutive stops. Where the network offers no walk between two stops, that
// leg is a straight line and the walk records routeQuality "straight-leg" so a page can call the route
// approximate. Output is deterministic: fixed key order, 5-decimal coordinates, km to 2 decimals.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadAppRules } = require("./report/map-inventory.js");
const { WALKS_FILE, walkDistanceKm, serializeWalks } = require("./lib/walks.js");

const APP_ROOT = path.join(__dirname, "..");
const COORDINATE_DECIMALS = 5;
// How far a stop may be from the network and still be joined to it (js/routing.js default is 250).
const MAX_SNAP_METRES = 250;

// Web Mercator, as the app projects the map: conformal, so "nearest" means nearest on the ground.
const toWorld = ([lon, lat]) => ({
  x: (lon * Math.PI) / 180,
  y: Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
});
const fromWorld = (point) => ({
  longitude: (point.x * 180) / Math.PI,
  latitude: ((2 * Math.atan(Math.exp(point.y)) - Math.PI / 2) * 180) / Math.PI,
});

let routing = null;
/** The app's routing module (js/routing.js is pure, so it loads into a bare context). */
function loadRouting() {
  if (!routing) {
    const context = vm.createContext({ console });
    vm.runInContext(fs.readFileSync(path.join(APP_ROOT, "js/routing.js"), "utf8"), context, { filename: "js/routing.js" });
    routing = vm.runInContext("({ buildRoutingGraph, findRoutePoints })", context);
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
  return buildNetwork(read("data/local-roads.geojson"), read("data/local-paths.geojson"));
}

const round = (value) => Number(value.toFixed(COORDINATE_DECIMALS));

/**
 * The walk's route and length from its stops. Returns { route, km, routeQuality } where routeQuality is
 * "straight-leg" if any leg had no walk on the network and undefined otherwise.
 */
function routeWalk(walk, network) {
  const { graph, distanceMetresFn } = network;
  const { findRoutePoints } = loadRouting();
  const route = [];
  let straightLeg = false;
  for (let i = 1; i < walk.stops.length; i += 1) {
    const from = [walk.stops[i - 1].lon, walk.stops[i - 1].lat];
    const to = [walk.stops[i].lon, walk.stops[i].lat];
    const points = findRoutePoints(graph, toWorld(from), toWorld(to), {
      toLatLon: fromWorld,
      distanceMetresFn,
      maxSnapMetres: MAX_SNAP_METRES,
    });
    let leg;
    if (points) {
      leg = points.map((point) => {
        const { longitude, latitude } = fromWorld(point);
        return [round(longitude), round(latitude)];
      });
    } else {
      straightLeg = true;
      leg = [from, to].map(([lon, lat]) => [round(lon), round(lat)]);
    }
    // The previous leg already ended on this stop.
    route.push(...(route.length ? leg.slice(1) : leg));
  }
  return {
    route,
    km: Number(walkDistanceKm(route).toFixed(2)),
    routeQuality: straightLeg ? "straight-leg" : undefined,
  };
}

/** The walks document with every route, km and routeQuality recomputed. */
function computeWalkRoutes(doc, network) {
  return {
    ...doc,
    walks: doc.walks.map((walk) => {
      const { routeQuality, ...rest } = walk;
      const { route, km, routeQuality: quality } = routeWalk(walk, network);
      return { ...rest, ...(quality ? { routeQuality: quality } : {}), km, route };
    }),
  };
}

function main(argv) {
  const check = argv.includes("--check");
  const file = path.join(APP_ROOT, WALKS_FILE);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const next = serializeWalks(computeWalkRoutes(doc, loadNetwork()));
  for (const walk of JSON.parse(next).walks) {
    console.log(`${walk.id}: ${walk.stops.length} stops, ${walk.km} km${walk.routeQuality ? ` (${walk.routeQuality})` : ""}`);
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

module.exports = { toWorld, fromWorld, buildNetwork, loadNetwork, routeWalk, computeWalkRoutes, MAX_SNAP_METRES };
