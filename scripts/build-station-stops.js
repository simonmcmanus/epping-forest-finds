#!/usr/bin/env node
"use strict";
// Writes netlify/functions/lib/station-stops.json: for each station on the map, its own TfL train stop ids and the bus
// stops just outside it (within BUS_METRES, at most MAX_BUS, chosen to reach the most routes). Run by hand when a station
// is added: `node scripts/build-station-stops.js`. TfL allows 50 requests a minute without a key, so it goes slowly.
const fs = require("node:fs");
const path = require("node:path");
const { key } = require("../js/station-lines.js");

const BUS_METRES = 200;
const RAIL_METRES = 400;
const MAX_BUS = 8;
const OUT = path.join(__dirname, "..", "netlify", "functions", "lib", "station-stops.json");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function stopsNear(lat, lon, types, radius) {
  await sleep(1500);
  const appKey = process.env.TFL_APP_KEY ? `&app_key=${encodeURIComponent(process.env.TFL_APP_KEY)}` : "";
  const res = await fetch(`https://api.tfl.gov.uk/StopPoint?lat=${lat}&lon=${lon}&stopTypes=${types}&radius=${radius}${appKey}`);
  if (!res.ok) throw new Error(`TfL HTTP ${res.status}`);
  return (await res.json()).stopPoints || [];
}

// The stops that add the most routes not yet reached, the nearer of equals first, then the rest by nearness.
function choose(stops) {
  const reached = new Set();
  const left = stops.filter((s) => s.lines?.length).sort((a, b) => a.distance - b.distance);
  const chosen = [];
  while (left.length && chosen.length < MAX_BUS) {
    const news = (s) => s.lines.filter((l) => !reached.has(l.id)).length;
    let best = 0;
    for (let i = 1; i < left.length; i++) if (news(left[i]) > news(left[best])) best = i;
    const [stop] = left.splice(best, 1);
    stop.lines.forEach((l) => reached.add(l.id));
    chosen.push(stop);
  }
  return chosen;
}

async function main() {
  const places = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "local-landmarks-transport.geojson"), "utf8"));
  const stations = places.features.filter((f) => ["station", "train_station"].includes(f.properties.category));
  const out = {};
  for (const { properties, geometry } of stations.sort((a, b) => a.properties.name.localeCompare(b.properties.name))) {
    const [lon, lat] = geometry.coordinates;
    const slug = key(properties.name);
    const rail = (await stopsNear(lat, lon, "NaptanMetroStation,NaptanRailStation", RAIL_METRES))
      .filter((s) => key(s.commonName) === slug).map((s) => s.id).sort();
    const bus = choose(await stopsNear(lat, lon, "NaptanPublicBusCoachTram", BUS_METRES)).map((s) => s.id).sort();
    out[slug] = { rail, bus };
    console.log(slug, rail.join(" "), `${bus.length} bus stops`);
  }
  fs.writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
}

main().catch((error) => { console.error(error); process.exit(1); });
