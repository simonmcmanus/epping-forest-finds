"use strict";
// "Getting there" for a town page: stations, bus stops, parking, taxis and bicycle parking, every item taken
// from the map's own data (data/local-landmarks-transport.geojson and data/local-landmarks-facilities.geojson,
// as scripts/report/map-inventory.js loadPlaces() reads them). Nothing is invented: a block with no source
// place is left out, and a name or a line the data does not carry is never filled in.
//
// Distances are straight-line metres from the town's station (or, with no station in the town, from the town
// centre), never from the visitor. A distance only means something against a stated origin, so the result
// carries that origin for the page to name.

const { pointInTown } = require("./towns.js");

// How far each kind of place is still "getting there" (metres): from the origin for all but the two station
// radii, which are from the town centre (a station inside the town within `townStation`, else the nearest
// one within `station`).
const RADIUS_METRES = { bus: 600, parking: 800, taxi: 800, bicycle: 500, station: 5000, townStation: 2000 };
const MAX_ITEMS = { stations: 4, bus: 6, parking: 3, taxi: 2, bicycle: 1 };
// A parking area's name must say it is somewhere to leave a car, and not be one of the private or
// non-visitor areas the data also carries (an area it names as disused or private, test-candidate parking).
const CAR_PARK_NAME = /car[\s-]?park|parking|drop[\s-]?off/i;
const NOT_VISITOR_PARKING = /disused|private|candidate|garage/i;

const STATION_KIND_LABEL = { underground: "Underground station", national_rail: "Train station" };

function sortedByDistance(items) {
  return items.sort((a, b) => a.metres - b.metres || a.name.localeCompare(b.name));
}

// One entry per name (a stop has a platform each side of the road): the nearest.
function nearestPerName(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = item.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The getting-there blocks for one town.
 * `places` is loadPlaces()'s result (each with latitude, longitude, category, name); `rules` the app rules
 * (distanceMetres, placeLabelFilterKey). Returns
 *   { origin: { kind: "station" | "centre", name }, stations, bus, parking, taxis, bicycle }
 * where stations are { id, name, kind, metres, inTown } (metres from the town centre) and the others
 * { id, name, metres, note? } (metres from the origin). Empty arrays mean the block is omitted.
 */
function gettingThere(town, places, rules) {
  const metresFrom = (lat, lon, place) => rules.distanceMetres(lat, lon, place.latitude, place.longitude);
  const fromCentre = (place) => metresFrom(town.centre.lat, town.centre.lon, place);
  const usable = places.filter((place) => Number.isFinite(place.latitude) && Number.isFinite(place.longitude));

  const stationCandidates = usable
    .filter((place) => place.name && (place.category === "station" || place.category === "train_station"))
    .map((place) => ({
      place,
      name: place.name,
      kind: STATION_KIND_LABEL[rules.placeLabelFilterKey(place)] || "Train station",
      metres: fromCentre(place),
      inTown: pointInTown(town, place.longitude, place.latitude),
    }));
  let stations = sortedByDistance(stationCandidates.filter((station) => station.inTown && station.metres <= RADIUS_METRES.townStation));
  if (!stations.length) {
    stations = sortedByDistance(stationCandidates.filter((station) => station.metres <= RADIUS_METRES.station)).slice(0, 1);
  }
  stations = stations.slice(0, MAX_ITEMS.stations);

  const primary = stations.length && stations[0].inTown ? stations[0] : null;
  const origin = primary
    ? { kind: "station", name: primary.name, lat: primary.place.latitude, lon: primary.place.longitude }
    : { kind: "centre", name: town.name, lat: town.centre.lat, lon: town.centre.lon };
  const near = (place) => metresFrom(origin.lat, origin.lon, place);

  const within = (list, radius) => list.map((item) => ({ ...item, metres: item.place ? near(item.place) : item.metres })).filter((item) => item.metres <= radius);

  const bus = nearestPerName(sortedByDistance(within(
    usable.filter((place) => place.name && (place.category === "bus_stop" || place.category === "bus_station"))
      .map((place) => ({ place, name: place.name })),
    RADIUS_METRES.bus
  ))).slice(0, MAX_ITEMS.bus);

  const parking = nearestPerName(sortedByDistance(within(
    usable.filter((place) => place.category === "parking" && place.name && CAR_PARK_NAME.test(place.name) && !NOT_VISITOR_PARKING.test(place.name))
      .map((place) => ({ place, name: place.name })),
    RADIUS_METRES.parking
  ))).slice(0, MAX_ITEMS.parking);

  // A taxi is an OpenStreetMap amenity=taxi: a rank, which may or may not carry a business name.
  const taxis = sortedByDistance(within(
    usable.filter((place) => place.category === "taxi")
      .map((place) => ({ place, name: place.name || "Taxi rank", note: place.name ? "Taxi" : "" })),
    RADIUS_METRES.taxi
  )).slice(0, MAX_ITEMS.taxi);

  const bicycle = sortedByDistance(within(
    usable.filter((place) => place.category === "bicycle_parking")
      .map((place) => ({ place, name: place.name || "Bicycle parking", note: place.name ? "Bicycle parking" : "" })),
    RADIUS_METRES.bicycle
  )).slice(0, MAX_ITEMS.bicycle);

  // `id` is the place's OpenStreetMap id in the data file, so a check can find the source feature.
  const clean = (items) => items.map(({ place, ...rest }) => ({ id: place.id, ...rest }));
  return {
    origin: { kind: origin.kind, name: origin.name },
    stations: clean(stations),
    bus: clean(bus),
    parking: clean(parking),
    taxis: clean(taxis),
    bicycle: clean(bicycle),
  };
}

module.exports = { gettingThere, RADIUS_METRES, MAX_ITEMS, STATION_KIND_LABEL };
