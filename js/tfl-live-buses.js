// Epping Forest Finds — real buses for the 3D Places map (spec/spec-data-rendering.md, "3D Places map"). Asked of TfL
// straight from the browser while that map is on screen (js/places-map.js), in one request for all of the map's routes.
// TfL predicts arrivals rather than giving positions, so the engine works out where each bus is from the next stop it is
// due at.
//
// A classic script loaded after js/tfl-live-trains.js, whose poller it uses (see app.html). Nothing happens until started.
(function (root) {
  // The routes the map has lines for (places-map/data/bus-routes.json).
  const ROUTES = ["20","101","179","215","230","257","275","397","w12","w14"];
  const URL_BUSES = `https://api.tfl.gov.uk/Line/${ROUTES.join(",")}/Arrivals`;
  // The answer for all of them is large, so it is asked for less often than the trains, and only on a fast connection
  // unless a panel is open for it.
  const EVERY_MS = 60000;
  const STALE_S = 120;
  // A stop it was due at this long ago is behind it.
  const OVERDUE_S = 20;
  const trains = () => root.TflLiveTrains || require("./tfl-live-trains.js");
  const good = (connection) => !(connection && connection.effectiveType && connection.effectiveType !== "4g");

  // [{ id, line, stop, seconds, way }]: for each bus the next stop it is due at. `way` is 0 for inbound, 1 for outbound,
  // and undefined where TfL does not say.
  function estimate(arrivals, now) {
    if (!Array.isArray(arrivals)) return [];
    const at = trains().serverNow(arrivals, now);
    const next = new Map();
    for (const item of arrivals) {
      const { vehicleId, lineId, naptanId, timeToStation, direction, timestamp } = item || {};
      if (!vehicleId || typeof lineId !== "string" || typeof naptanId !== "string" || !Number.isFinite(timeToStation)) continue;
      const age = Math.max(0, (at - Date.parse(timestamp)) / 1000) || 0;
      if (age > STALE_S) continue;
      const seconds = timeToStation - age;
      if (seconds < -OVERDUE_S) continue;
      const key = `${lineId}:${vehicleId}`;
      const had = next.get(key);
      if (had && had.seconds <= seconds) continue;
      next.set(key, { id: vehicleId, line: lineId, stop: naptanId, seconds, way: { inbound: 0, outbound: 1 }[direction] });
    }
    return [...next.values()];
  }

  // One bus tapped in a departures board, of any route: its own predictions, the stop it is due at next, and where that
  // stop is ([lon, lat], or null where TfL does not say). { arrivals, next: { name, seconds } | null, geo }.
  async function find({ line, id }, get = (url) => root.fetch(url, { signal: root.AbortSignal?.timeout(12000) })) {
    const read = async (url) => {
      const response = await get(url);
      if (!response.ok) throw new Error(`TfL ${response.status}`);
      return response.json();
    };
    const all = await read(`https://api.tfl.gov.uk/Vehicle/${encodeURIComponent(id)}/Arrivals`);
    const arrivals = (Array.isArray(all) ? all : []).filter((item) => item?.lineId === line && item.vehicleId === id);
    const [next] = arrivals.filter((item) => typeof item.naptanId === "string" && item.timeToStation >= -OVERDUE_S).sort((a, b) => a.timeToStation - b.timeToStation);
    if (!next) return { arrivals, next: null, geo: null };
    let geo = null;
    try {
      const { lon, lat } = await read(`https://api.tfl.gov.uk/StopPoint/${encodeURIComponent(next.naptanId)}`);
      if (Number.isFinite(lon) && Number.isFinite(lat)) geo = [lon, lat];
    } catch { /* its times are still worth showing */ }
    return { arrivals, next: { name: next.stationName || "", seconds: next.timeToStation }, geo };
  }

  function poller({ onBuses, ...world }) {
    return trains().poller({ ...world, onTrains: onBuses, url: URL_BUSES, read: estimate, every: EVERY_MS, flag: "__ffLiveBusesOn", good, holds: true });
  }

  const api = { ROUTES, estimate, find, poller };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TflLiveBuses = api;
})(typeof window !== "undefined" ? window : globalThis);
