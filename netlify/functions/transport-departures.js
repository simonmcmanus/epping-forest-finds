const TFL_BASE = "https://api.tfl.gov.uk";
const UPSTREAM_TIMEOUT_MS = 4000;

// Live arrivals move by the minute, but everyone tapping the same stop within half a minute can
// share one answer. The query is the stop's own coordinates from the map data, so the cache key is
// the same for every visitor. Errors are never cached.
const CACHED_HEADERS = {
  "Cache-Control": "public, max-age=0, must-revalidate",
  "Netlify-CDN-Cache-Control": "public, s-maxage=30, stale-while-revalidate=30",
  "Netlify-Vary": "query=lat|lon|type|name",
};

let warnedMissingKey = false;

// lat and lon go straight into TfL's query string, so each must be a plain decimal inside its range.
// Anything else (a "&" or a second parameter smuggled into the value) is refused before a URL is built,
// and the cached answer is then always for a real coordinate pair.
const DECIMAL_PATTERN = /^-?\d{1,3}(?:\.\d{1,10})?$/;
function parseCoordinate(value, limit) {
  if (typeof value !== "string" || !DECIMAL_PATTERN.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= limit ? number : null;
}

const q = (value) => encodeURIComponent(String(value));

function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timeoutId));
}

// A compass bearing tells a rider nothing they can act on -- "towards 225" or
// "towards NE" reads as noise next to "towards Walthamstow Central" -- so any
// value that is only a bearing (degrees, compass letters, or bare compass
// words) is rejected rather than shown as the stop's direction.
const COMPASS_BEARING_REGEX = /^(?:\d{1,3}(?:\.\d+)?\s*(?:°|deg(?:rees)?)?|(?:north|south|east|west)(?:[\s-]?(?:north|south|east|west))?)$/i;
// Letter compass points come through uppercase ("NE", "SSW"); matching them
// case-insensitively would also swallow short place names like "New".
const COMPASS_POINT_REGEX = /^[NSEW]{1,3}$/;

function normalizeDirectionText(value) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  if (/^stop\s+[a-z0-9]$/i.test(cleaned)) return null;
  if (COMPASS_BEARING_REGEX.test(cleaned) || COMPASS_POINT_REGEX.test(cleaned)) return null;
  return cleaned.replace(/^towards\s+/i, "");
}

function uniqueDirections(values) {
  const seen = new Set();
  const directions = [];
  for (const value of values) {
    const normalized = normalizeDirectionText(value);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    directions.push(normalized);
  }
  return directions;
}

function summarizeDirections(directions) {
  if (!directions.length) return null;
  if (directions.length === 1) return directions[0];
  if (directions.length === 2) return `${directions[0]} / ${directions[1]}`;
  return `${directions[0]} / ${directions[1]} + ${directions.length - 2} more`;
}

function stopMetadataDirection(stopPoint) {
  if (!stopPoint || typeof stopPoint !== "object") return null;

  const additionalProperties = Array.isArray(stopPoint.additionalProperties) ? stopPoint.additionalProperties : [];
  for (const property of additionalProperties) {
    const descriptor = [
      property && property.category,
      property && property.key,
      property && property.sourceSystemKey,
      property && property.description,
    ].filter(Boolean).join(" ");
    // TfL stop metadata is inconsistent, so match any property whose label looks
    // direction-related and then normalize the associated value.
    if (!/towards|destination|direction/i.test(descriptor)) continue;
    const direction = normalizeDirectionText(property && (property.value || property.description));
    if (direction) return direction;
  }

  const indicator = normalizeDirectionText(stopPoint.indicator);
  if (indicator && /bound|towards|via/i.test(indicator)) {
    return indicator;
  }

  return null;
}

function busStopDirection(stopPoint, rawArrivals) {
  const metadataDirection = stopMetadataDirection(stopPoint);
  if (metadataDirection) return metadataDirection;
  const directions = arrivalDirections(rawArrivals);
  return summarizeDirections(directions);
}

function arrivalDirections(rawArrivals) {
  const arrivals = Array.isArray(rawArrivals) ? rawArrivals : [];
  return uniqueDirections(arrivals.map((arrival) => arrival && (arrival.towards || arrival.destinationName)));
}

exports.handler = async (event) => {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  };

  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 204,
      headers: {
        ...headers,
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
      body: "",
    };
  }

  if (event.httpMethod !== "GET") {
    return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
  }

  const p = event.queryStringParameters || {};
  const { lat, lon, type, name } = p;

  if (!lat || !lon || !type) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Missing lat, lon or type" }) };
  }

  if (type !== "bus" && type !== "train") {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid type, must be bus or train" }) };
  }

  const latitude = parseCoordinate(lat, 90);
  const longitude = parseCoordinate(lon, 180);
  if (latitude === null || longitude === null) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid lat or lon, must be decimal coordinates" }) };
  }

  const appKey = process.env.TFL_APP_KEY;
  // Without a key every visitor shares TfL's small anonymous allowance.
  if (!appKey && !warnedMissingKey) {
    warnedMissingKey = true;
    console.warn("[transport-departures] TFL_APP_KEY is not set; TfL's anonymous rate limit applies");
  }
  const ok = (body) => ({ statusCode: 200, headers: { ...headers, ...CACHED_HEADERS }, body: JSON.stringify(body) });
  const keyQs = appKey ? `&app_key=${q(appKey)}` : "";
  const arrivalsUrl = (id) => `${TFL_BASE}/StopPoint/${q(id)}/Arrivals${appKey ? `?app_key=${q(appKey)}` : ""}`;

  try {
    let rawArrivals = [];
    let stopName = null;
    let stopDirection = null;

    if (type === "bus") {
      const stopRes = await fetchWithTimeout(
        `${TFL_BASE}/StopPoint?lat=${q(latitude)}&lon=${q(longitude)}&stopTypes=NaptanPublicBusCoachTram&radius=200${keyQs}`
      );
      if (!stopRes.ok) throw new Error(`TfL StopPoint HTTP ${stopRes.status}`);
      const stopData = await stopRes.json();
      const stops = Array.isArray(stopData.stopPoints) ? stopData.stopPoints : [];
      if (!stops.length) {
        return ok({ departures: [], stopName: null });
      }
      // Use only the single closest stop so we show departures from the tapped
      // stop only — not buses from the opposite-direction stop across the road.
      const nearestStop = stops[0];
      stopName = nearestStop.commonName;

      const res = await fetchWithTimeout(arrivalsUrl(nearestStop.id));
      // A failed lookup must surface as an error (502, never cached), not as a cacheable "no departures".
      if (!res.ok) throw new Error(`TfL Arrivals HTTP ${res.status}`);
      rawArrivals = await res.json();
      stopDirection = busStopDirection(nearestStop, rawArrivals);
    } else {
      // Train/underground: try lat/lon first, fall back to name search
      const stopRes = await fetchWithTimeout(
        `${TFL_BASE}/StopPoint?lat=${q(latitude)}&lon=${q(longitude)}&stopTypes=NaptanMetroStation,NaptanRailStation&radius=500${keyQs}`
      );
      if (!stopRes.ok) throw new Error(`TfL StopPoint HTTP ${stopRes.status}`);
      const stopData = await stopRes.json();
      const stops = Array.isArray(stopData.stopPoints) ? stopData.stopPoints : [];

      let stopId;
      if (stops.length) {
        stopId = stops[0].id;
        stopName = stops[0].commonName;
      } else if (name) {
        const searchRes = await fetchWithTimeout(
          `${TFL_BASE}/StopPoint/Search/${encodeURIComponent(name)}?modes=tube,overground,elizabeth-line,national-rail&maxResults=5${keyQs}`
        );
        if (!searchRes.ok) throw new Error(`TfL Search HTTP ${searchRes.status}`);
        const searchData = await searchRes.json();
        const matches = Array.isArray(searchData.matches) ? searchData.matches : [];
        if (!matches.length) {
          return ok({ departures: [], stopName: null });
        }
        stopId = matches[0].id;
        stopName = matches[0].name;
      } else {
        return ok({ departures: [], stopName: null });
      }

      const arrivalsRes = await fetchWithTimeout(arrivalsUrl(stopId));
      if (!arrivalsRes.ok) throw new Error(`TfL Arrivals HTTP ${arrivalsRes.status}`);
      rawArrivals = await arrivalsRes.json();
    }

    const departures = (Array.isArray(rawArrivals) ? rawArrivals : [])
      .sort((a, b) => a.timeToStation - b.timeToStation)
      .map((a) => ({
        line: a.lineName || a.lineId || "–",
        direction: a.towards || a.destinationName || "",
        minutesAway: Math.max(0, Math.round(a.timeToStation / 60)),
        due: a.timeToStation <= 30,
        // For the countdown on the page, and to open that bus's way (js/transit.js).
        expected: a.expectedArrival,
        lineId: a.lineId,
        vehicleId: a.vehicleId,
      }));

    return ok({ departures, stopName, stopDirection });
  } catch (error) {
    return {
      statusCode: 502,
      headers,
      body: JSON.stringify({ error: String(error.message || "Transport lookup failed") }),
    };
  }
};

exports._private = {
  normalizeDirectionText,
  uniqueDirections,
  stopMetadataDirection,
  arrivalDirections,
  summarizeDirections,
  busStopDirection,
};
