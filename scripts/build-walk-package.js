"use strict";

/*
 * Refresh the research package in data/walks and its standalone ZIP.
 *
 * The City of London service is public, returns GeoJSON, and exposes the
 * official trail metadata alongside each route line. The additional route
 * records are deliberately kept in a hand-reviewed JSON file because their
 * public sources usually expose a leaflet or narrative, not a machine-readable
 * track.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const WALKS_DIR = path.join(ROOT, "data", "walks");
const ZIP_PATH = path.join(ROOT, "assets", "epping-forest-walks.zip");
const GIS_BASE = "https://www.mapping.cityoflondon.gov.uk/arcgis/rest/services/COMPASS_Epping/MapServer";
const RETRIEVED_DATE = process.env.WALK_DATA_RETRIEVED_AT || "2026-12-14";

const OFFICIAL_TRAILS = [
  { layer: 0, id: "golden-hill-trail", markerLabel: "Golding’s Hill Pond", iconSource: "data/icons/ponds.png" },
  { layer: 1, id: "warlies-park-trail", markerLabel: "Park entrance west of Upshire Village Hall", iconSource: "data/icons/nature.png" },
  { layer: 2, id: "chestnut-trail", markerLabel: "Warren Road entrance", iconSource: "data/icons/tree.png" },
  { layer: 3, id: "gifford-wood-trail", markerLabel: "Sergeant’s Green Lane", iconSource: "data/icons/tree.png" },
  { layer: 4, id: "holly-trail", markerLabel: "Chingford Plain", iconSource: "data/icons/trees/holly.png" },
  { layer: 5, id: "hornbeam-trail", markerLabel: "Snaresbrook Road", iconSource: "data/icons/trees/hornbeam.png" },
  { layer: 6, id: "lime-trail", markerLabel: "Harrow Road Sports Pavilion", iconSource: "data/icons/tree.png" },
  { layer: 7, id: "oak-trail", markerLabel: "Theydon Bois Underground Station", iconSource: "data/icons/trees/oak.png" },
  { layer: 8, id: "rowan-trail", markerLabel: "Knighton Lane Car Park", iconSource: "data/icons/nature.png" },
  { layer: 9, id: "willow-trail", markerLabel: "Connaught Water", iconSource: "data/icons/ponds.png" },
];

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function iconFileFor(id) {
  return `icons/${id}.png`;
}

function markerFor(coordinates, label) {
  return {
    label,
    latitude: Number(coordinates[1].toFixed(6)),
    longitude: Number(coordinates[0].toFixed(6)),
    accuracy: "official-gis-start-vertex",
  };
}

function firstCoordinate(geometry) {
  if (geometry.type === "LineString") return geometry.coordinates[0];
  return geometry.coordinates[0][0];
}

function lastCoordinate(geometry) {
  if (geometry.type === "LineString") return geometry.coordinates.at(-1);
  return geometry.coordinates.at(-1).at(-1);
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GIS request failed (${response.status}): ${url}`);
  return response.json();
}

async function fetchOfficialTrails() {
  const features = [];
  for (const route of OFFICIAL_TRAILS) {
    const query = new URLSearchParams({
      where: "1=1",
      outFields: "*",
      returnGeometry: "true",
      outSR: "4326",
      f: "geojson",
    });
    const source = `${GIS_BASE}/${route.layer}/query?${query}`;
    const collection = await fetchJson(source);
    const feature = collection.features?.[0];
    if (!feature || !["LineString", "MultiLineString"].includes(feature.geometry?.type)) {
      throw new Error(`Expected a line geometry for ${route.id}`);
    }
    const start = firstCoordinate(feature.geometry);
    const end = lastCoordinate(feature.geometry);
    const p = feature.properties || {};
    features.push({
      type: "Feature",
      id: route.id,
      geometry: feature.geometry,
      properties: {
        id: route.id,
        name: p.NAME,
        terrain: p.COMMENT_ || null,
        time: p.TIME_TAKEN || null,
        distance: p.DISTANCE || null,
        source: p.SOURCE || null,
        sourceUrl: GIS_BASE,
        sourceLayer: route.layer,
        marker: markerFor(start, route.markerLabel),
        markerEnd: markerFor(end, route.markerLabel),
        markerAccuracy: "official-gis-start-vertex",
        geometrySource: "City of London COMPASS_Epping ArcGIS layer",
        icon: iconFileFor(route.id),
        iconSource: route.iconSource,
      },
    });
  }
  return {
    type: "FeatureCollection",
    name: "Epping Forest official waymarked trails",
    metadata: {
      retrievedDate: RETRIEVED_DATE,
      coordinateReferenceSystem: "WGS84 / EPSG:4326",
      coordinateOrder: "[longitude, latitude]",
      source: GIS_BASE,
      count: features.length,
    },
    features,
  };
}

function buildManifest(official, additional, leads, osmRoutes, sourceAssets, routeData) {
  return {
    packageName: "Epping Forest walks",
    packageVersion: "1.3.0",
    retrievedDate: RETRIEVED_DATE,
    coordinateConventions: {
      geojson: "[longitude, latitude]",
      markerObjects: "latitude and longitude fields",
    },
    contents: {
      officialRouteFeatures: official.features.length,
      additionalWalkRecords: additional.walks.length,
      discoveryLeads: leads.leads.length,
      perWalkIcons: official.features.length + additional.walks.length,
      openRouteGeometryFeatures: osmRoutes.features.length,
      sourceAssetLinks: sourceAssets.assets.length,
      routeDataRecords: routeData.length,
    },
    sources: [
      { name: "City of London COMPASS_Epping GIS", url: GIS_BASE },
      { name: "City of London walking page", url: "https://www.cityoflondon.gov.uk/things-to-do/green-spaces/epping-forest/activities-in-epping-forest/walking-and-running-in-epping-forest" },
      { name: "Epping Forest Heritage Trust walks", url: "https://efht.org.uk/discover-epping-forest/epping-forest-walks-and-maps/" },
      { name: "Visit Epping Forest Countrycare", url: "https://www.visiteppingforest.org/explore/countrycare" },
    ],
    notes: [
      "Official route lines are fetched from the public GIS service and stored as WGS84 GeoJSON.",
      "Additional records preserve source links and marker accuracy rather than inventing route geometry.",
      "Open route geometry is stored separately in osm-routes.geojson and is derived from OpenStreetMap relations under ODbL 1.0 with attribution.",
      "route-data.json contains one object per requested walk; publisher-only records have an empty route and a permission reminder.",
      "Beech Trail is kept as a legacy/unverified record because it is present in older material but absent from the current GIS layer query.",
    ],
  };
}

function stagePackage(official, additional, leads, manifest, osmRoutes, sourceAssets, routeData) {
  const stageParent = fs.mkdtempSync(path.join(os.tmpdir(), "epping-forest-walks-"));
  const packageDir = path.join(stageParent, "epping-forest-walks");
  const iconsDir = path.join(packageDir, "icons");
  fs.mkdirSync(iconsDir, { recursive: true });

  writeJson(path.join(packageDir, "official-trails.geojson"), official);
  writeJson(path.join(packageDir, "additional-walks.json"), additional);
  writeJson(path.join(packageDir, "discovery-leads.json"), leads);
  writeJson(path.join(packageDir, "osm-routes.geojson"), osmRoutes);
  writeJson(path.join(packageDir, "source-assets.json"), sourceAssets);
  writeJson(path.join(packageDir, "route-data.json"), routeData);
  writeJson(path.join(packageDir, "manifest.json"), manifest);
  fs.copyFileSync(path.join(WALKS_DIR, "README.md"), path.join(packageDir, "README.md"));

  const iconSources = new Map();
  for (const feature of official.features) iconSources.set(feature.properties.icon, feature.properties.iconSource);
  for (const walk of additional.walks) iconSources.set(iconFileFor(walk.id), walk.iconSource);
  for (const [target, source] of iconSources) {
    const sourcePath = path.join(ROOT, source);
    if (!fs.existsSync(sourcePath)) throw new Error(`Missing icon source: ${source}`);
    fs.copyFileSync(sourcePath, path.join(packageDir, target));
  }

  fs.mkdirSync(path.dirname(ZIP_PATH), { recursive: true });
  if (fs.existsSync(ZIP_PATH)) fs.unlinkSync(ZIP_PATH);
  execFileSync("zip", ["-qr", ZIP_PATH, "epping-forest-walks"], { cwd: stageParent });
  fs.rmSync(stageParent, { recursive: true, force: true });
}

async function main() {
  fs.mkdirSync(WALKS_DIR, { recursive: true });
  const official = await fetchOfficialTrails();
  const additionalSource = JSON.parse(fs.readFileSync(path.join(WALKS_DIR, "additional-walks.json"), "utf8"));
  const additional = {
    ...additionalSource,
    walks: additionalSource.walks.map((walk) => ({ ...walk, icon: iconFileFor(walk.id) })),
  };
  const leads = JSON.parse(fs.readFileSync(path.join(WALKS_DIR, "discovery-leads.json"), "utf8"));
  const osmRoutes = JSON.parse(fs.readFileSync(path.join(WALKS_DIR, "osm-routes.geojson"), "utf8"));
  const sourceAssets = JSON.parse(fs.readFileSync(path.join(WALKS_DIR, "source-assets.json"), "utf8"));
  const routeData = JSON.parse(fs.readFileSync(path.join(WALKS_DIR, "route-data.json"), "utf8"));
  const manifest = buildManifest(official, additional, leads, osmRoutes, sourceAssets, routeData);
  writeJson(path.join(WALKS_DIR, "additional-walks.json"), additional);
  writeJson(path.join(WALKS_DIR, "official-trails.geojson"), official);
  writeJson(path.join(WALKS_DIR, "manifest.json"), manifest);
  stagePackage(official, additional, leads, manifest, osmRoutes, sourceAssets, routeData);
  console.log(`Wrote ${official.features.length} official route features, ${additional.walks.length} additional walk records, ${leads.leads.length} discovery leads`);
  console.log(`Wrote ${ZIP_PATH}`);
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
