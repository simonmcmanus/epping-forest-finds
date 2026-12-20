// The Nearby screen's sunset line: a small, standard solar calculation for the Forest's centre (no location
// permission and no network), and the one quiet sentence shown in the last two hours of light. Pure; loaded before
// inspector.js, which places the line in the Nearby list (nearbySunsetLineHtml).

const SUNSET_WINDOW_MINUTES = 120;
// The Forest's centre (the same point the cow lookup centres on): sunset differs by seconds across the Forest.
const SUNSET_FOREST_CENTRE = { latitude: 51.656022523996725, longitude: 0.06371428038973509 };

// Sunset as a Date (the NOAA general solar position formulas, within about two minutes) for the UTC calendar day of
// `date`, or null where the sun does not set that day (not the case in the UK).
function sunsetTime(date, latitude = SUNSET_FOREST_CENTRE.latitude, longitude = SUNSET_FOREST_CENTRE.longitude) {
  if (!date || typeof date.getTime !== "function" || Number.isNaN(date.getTime())) return null;
  // The UTC calendar day is safe here: the Forest's sunset is always between about 15:40 and 20:25 UTC, never near midnight.
  const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const dayOfYear = Math.round((dayStart - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000) + 1;
  const g = (2 * Math.PI / 365) * (dayOfYear - 1);
  const equationOfTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const declination = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const lat = latitude * Math.PI / 180;
  // 90.833 degrees: the sun's disc touching the horizon, allowing for refraction.
  const cosHourAngle = Math.cos(90.833 * Math.PI / 180) / (Math.cos(lat) * Math.cos(declination)) - Math.tan(lat) * Math.tan(declination);
  if (cosHourAngle < -1 || cosHourAngle > 1) return null;
  const hourAngleDegrees = Math.acos(cosHourAngle) * 180 / Math.PI;
  const minutesUtc = 720 - 4 * (longitude - hourAngleDegrees) - equationOfTime;
  return new Date(dayStart + Math.round(minutesUtc) * 60000); // to the minute, as it is shown
}

// "3:52pm" in the device's own time, as the app writes clock times elsewhere (no space, lower-case am/pm).
function sunsetClockText(date) {
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours % 12 === 0 ? 12 : hours % 12}:${minutes}${hours < 12 ? "am" : "pm"}`;
}

function sunsetLightLeftText(minutes) {
  const rounded = Math.max(5, Math.round(minutes / 5) * 5);
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  const hourPart = hours ? `${hours} hour${hours === 1 ? "" : "s"}` : "";
  const minutePart = rest ? `${rest} minutes` : "";
  return [hourPart, minutePart].filter(Boolean).join(" ");
}

// The line for `now`, or "" outside the last two hours before sunset and after it.
function sunsetLineText(now = new Date()) {
  const sunset = sunsetTime(now);
  if (!sunset) return "";
  const minutesLeft = (sunset.getTime() - now.getTime()) / 60000;
  if (!(minutesLeft > 0 && minutesLeft <= SUNSET_WINDOW_MINUTES)) return "";
  return `Sunset is at ${sunsetClockText(sunset)}. About ${sunsetLightLeftText(minutesLeft)} of light left.`;
}
