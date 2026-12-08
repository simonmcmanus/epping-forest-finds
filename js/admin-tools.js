// Pure helpers for the admin dashboard (map gestures, track hit-testing and summaries, beta filter, window labels).
// No DOM, state or app globals: works as a classic <script> (window.AdminTools) and via require().
(function (root) {
  const GAP_MS = 3 * 60 * 1000; // same 3-minute rule as the navigation journeys

  function clampNumber(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  // Two-finger pinch. The map's screen position is  s = c + pan + zoom * (q - c)  (c = canvas centre, q = the world point's
  // position at zoom 1 and no pan), so keeping the world point that started under the first midpoint under the current midpoint gives
  //   pan' = mid1 - c - zoom1 * (mid0 - c - pan0) / zoom0.
  // start: { zoom, panX, panY, mid:{x,y}, dist }  now: { mid:{x,y}, dist }  size: { width, height }  limits: { min, max }
  function pinchViewport(start, now, size, limits) {
    const startDist = Math.max(start.dist, 1);
    const zoom = clampNumber(start.zoom * (Math.max(now.dist, 1) / startDist), limits.min, limits.max);
    const cx = size.width / 2;
    const cy = size.height / 2;
    const ratio = zoom / start.zoom;
    return {
      zoom,
      panX: now.mid.x - cx - ratio * (start.mid.x - cx - start.panX),
      panY: now.mid.y - cy - ratio * (start.mid.y - cy - start.panY),
    };
  }

  function segmentProjection(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : clampNumber(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1);
    return { t, distance: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) };
  }

  function pointSegmentDistance(px, py, ax, ay, bx, by) {
    return segmentProjection(px, py, ax, ay, bx, by).distance;
  }

  // tracks: [{ uid, walk?, points: [{x, y}, ...] }] in canvas pixels, or the typed form { uid, walk?, n, xs, ys, gaps?, bbox? } (gaps[i] = 1 means no line joins ping i-1 to ping i;
  // bbox rejects a track the point is nowhere near). Returns the closest track within tolerance as
  // { uid, walk, distance, index, t } (walk is the track's own `walk` field, if any): index is the segment's first point and t how far along it (0..1) the tap was nearest; or null.
  function nearestTrackAt(tracks, x, y, tolerance) {
    let best = null;
    for (const track of tracks) {
      const box = track.bbox;
      if (box && (x < box.minX - tolerance || x > box.maxX + tolerance || y < box.minY - tolerance || y > box.maxY + tolerance)) continue;
      const typed = !!track.xs;
      const count = typed ? track.n : track.points.length;
      for (let i = 0; i < count; i += 1) {
        const ax = typed ? track.xs[i] : track.points[i].x;
        const ay = typed ? track.ys[i] : track.points[i].y;
        let bx = ax;
        let by = ay;
        if (i + 1 < count && !(typed && track.gaps && track.gaps[i + 1])) {
          bx = typed ? track.xs[i + 1] : track.points[i + 1].x;
          by = typed ? track.ys[i + 1] : track.points[i + 1].y;
        }
        const { t, distance } = segmentProjection(x, y, ax, ay, bx, by);
        if (distance <= tolerance && (!best || distance < best.distance)) best = { uid: track.uid, walk: track.walk, distance, index: i, t };
      }
    }
    return best;
  }

  const WALK_GAP_MS = 30 * 60 * 1000; // a longer silence than this starts a new walk

  // One user's pings (any order) split into walks: arrays of the original events, oldest first, a new walk after a gap of more
  // than 30 minutes. Pings without a readable time or position are dropped.
  function splitWalks(events, gapMs = WALK_GAP_MS) {
    const pings = (events || [])
      .filter((e) => e && e.lat != null && e.lng != null && Number.isFinite(Number(e.lat)) && Number.isFinite(Number(e.lng)) && Number.isFinite(Date.parse(e.ts)))
      .map((e) => ({ e, t: Date.parse(e.ts) }))
      .sort((a, b) => a.t - b.t);
    const walks = [];
    let last = null;
    for (const p of pings) {
      if (!last || p.t - last > gapMs) walks.push([]);
      walks[walks.length - 1].push(p.e);
      last = p.t;
    }
    return walks;
  }

  function metres(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
      + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // events: one user's location pings ({ts, lat, lng}). Sorted by time; pings without a readable time or position are ignored.
  // distanceM is the sum of straight-line hops, skipping any hop more than 3 minutes long (a gap, not a walk).
  function summariseTrack(events) {
    const pings = (events || [])
      .filter((e) => e && e.lat != null && e.lng != null)
      .map((e) => ({ t: Date.parse(e.ts), lat: Number(e.lat), lng: Number(e.lng) }))
      .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .sort((a, b) => a.t - b.t);
    if (!pings.length) return null;
    let distanceM = 0;
    for (let i = 1; i < pings.length; i += 1) {
      if (pings[i].t - pings[i - 1].t > GAP_MS) continue;
      distanceM += metres(pings[i - 1].lat, pings[i - 1].lng, pings[i].lat, pings[i].lng);
    }
    const first = pings[0];
    const last = pings[pings.length - 1];
    return {
      count: pings.length,
      start: { t: first.t, lat: first.lat, lng: first.lng },
      stop: { t: last.t, lat: last.lat, lng: last.lng },
      durationMs: last.t - first.t,
      distanceM,
    };
  }

  function formatDuration(ms) {
    const total = Math.max(0, Math.round(ms / 1000));
    if (total < 60) return `${total} s`;
    const minutes = Math.round(total / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return `${hours} h ${minutes % 60} min`;
  }

  function formatDistance(m) {
    return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`;
  }

  // Time frame choices: value is the `days` query value; 24 hours is one day.
  const WINDOW_OPTIONS = [
    { value: "1", label: "24 hours" },
    { value: "7", label: "7 days" },
    { value: "30", label: "30 days" },
    { value: "90", label: "90 days" },
    { value: "all", label: "All" },
  ];
  const DEFAULT_WINDOW = "30";

  function normaliseWindow(value) {
    const text = String(value == null ? "" : value).trim().toLowerCase();
    return WINDOW_OPTIONS.some((o) => o.value === text) ? text : DEFAULT_WINDOW;
  }

  // "the last 7 days", "the last 24 hours", "all history"
  function windowPhrase(days) {
    if (!Number.isFinite(days)) return "all history";
    return days === 1 ? "the last 24 hours" : `the last ${days} days`;
  }

  // Short form for the Stats card: "24 hours", "30 days".
  function windowShort(days) {
    if (!Number.isFinite(days)) return "All history";
    return days === 1 ? "24 hours" : `${days} days`;
  }

  // Windows to try, in order: the one asked for, then the 7 and 1 day fallbacks that are shorter than it.
  function windowAttempts(requested) {
    const asked = normaliseWindow(requested);
    const attempts = [asked];
    for (const fallback of ["7", "1"]) {
      if (asked === "all" || Number(asked) > Number(fallback)) attempts.push(fallback);
    }
    return attempts;
  }

  // Beta filter: keep events the server marked beta (event.beta === true).
  function onlyBeta(events) {
    return (events || []).filter((e) => e && e.beta === true);
  }

  // ---- Map insights: colours, place bubbles, time range, replay ----

  // FNV-1a over the uid: the same person always gets the same palette entry, whatever order the data arrives in.
  function hashString(text) {
    let h = 0x811c9dc5;
    const s = String(text == null ? "" : text);
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }
  function colourForUid(uid, palette) {
    return palette[hashString(uid) % palette.length];
  }

  // taps: [{ key, name, uid, lat, lng, t }] -> one entry per key { key, name, lat, lng (mean), taps, people, uids }, busiest first.
  function aggregatePlaces(taps) {
    const byKey = new Map();
    for (const tap of taps || []) {
      if (!tap || !Number.isFinite(tap.lat) || !Number.isFinite(tap.lng)) continue;
      let p = byKey.get(tap.key);
      if (!p) { p = { key: tap.key, name: tap.name, latSum: 0, lngSum: 0, taps: 0, uids: new Set() }; byKey.set(tap.key, p); }
      p.latSum += tap.lat;
      p.lngSum += tap.lng;
      p.taps += 1;
      p.uids.add(tap.uid);
      if (!p.name && tap.name) p.name = tap.name;
    }
    return [...byKey.values()]
      .map((p) => ({ key: p.key, name: p.name, lat: p.latSum / p.taps, lng: p.lngSum / p.taps, taps: p.taps, people: p.uids.size, uids: p.uids }))
      .sort((a, b) => b.taps - a.taps || String(a.key).localeCompare(String(b.key)));
  }

  // Area follows taps (radius on a square-root scale, 5 to 22 px at zoom 1), growing gently with zoom (about 12% per doubling).
  function bubbleRadius(taps, maxTaps, zoom) {
    const share = Math.sqrt(clampNumber(taps / Math.max(1, maxTaps), 0, 1));
    const grow = clampNumber(1 + 0.12 * Math.log2(Math.max(zoom, 0.01)), 0.9, 1.6);
    return (5 + 17 * share) * grow;
  }

  // range: { from, to } in ms (inclusive) or null for everything.
  function inRange(t, range) {
    return !range || (t >= range.from && t <= range.to);
  }
  function filterByRange(items, timeOf, range) {
    return range ? items.filter((item) => inRange(timeOf(item), range)) : items;
  }

  const DAY_MS = 24 * 60 * 60 * 1000;
  // Milliseconds since local midnight: One day mode folds every walk onto this clock.
  function timeOfDayMs(ms) {
    const d = new Date(ms);
    return ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1000 + d.getMilliseconds();
  }

  // One walk's pings as typed arrays, built once per data load: { t, lat, lng, n, start, end }.
  function buildWalkTimes(walk) {
    const pings = (walk || []).filter((e) => e && Number.isFinite(Date.parse(e.ts)) && Number.isFinite(Number(e.lat)) && Number.isFinite(Number(e.lng)));
    const n = pings.length;
    const t = new Float64Array(n);
    const lat = new Float64Array(n);
    const lng = new Float64Array(n);
    for (let i = 0; i < n; i += 1) { t[i] = Date.parse(pings[i].ts); lat[i] = Number(pings[i].lat); lng[i] = Number(pings[i].lng); }
    return { t, lat, lng, n, start: n ? t[0] : NaN, end: n ? t[n - 1] : NaN };
  }

  // Index of the last ping at or before time (-1 when before the first).
  function indexAtOrBefore(times, n, time) {
    let lo = 0;
    let hi = n - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= time) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
  }

  // Where the walker is at `time`, written into `out` (no allocation per call); null outside the walk.
  function positionAt(walk, time, out) {
    if (!walk || !walk.n || time < walk.start || time > walk.end) return null;
    const i = indexAtOrBefore(walk.t, walk.n, time);
    if (i < 0) return null;
    if (i >= walk.n - 1 || walk.t[i] === time) { out.lat = walk.lat[i]; out.lng = walk.lng[i]; return out; }
    const f = (time - walk.t[i]) / (walk.t[i + 1] - walk.t[i]);
    out.lat = walk.lat[i] + (walk.lat[i + 1] - walk.lat[i]) * f;
    out.lng = walk.lng[i] + (walk.lng[i + 1] - walk.lng[i]) * f;
    return out;
  }

  // The pings within trailMs behind the playhead: { from, to } indices, or null (outside the walk, or none that recent).
  function trailRange(walk, time, trailMs) {
    if (!walk || !walk.n || time < walk.start || time > walk.end) return null;
    const to = indexAtOrBefore(walk.t, walk.n, time);
    if (to < 0) return null;
    let from = to;
    while (from > 0 && walk.t[from - 1] >= time - trailMs) from -= 1;
    return walk.t[from] >= time - trailMs ? { from, to } : null;
  }

  // One day mode: the walk's time of day against a playhead that is a time of day (ms since midnight).
  // Returns the real time inside the walk that the playhead means, or NaN when the walk is not under way at that time of day.
  function foldedTime(walk, tod) {
    if (!walk || !walk.n) return NaN;
    let rel = tod - timeOfDayMs(walk.start);
    if (rel < 0) rel += DAY_MS;
    return rel <= walk.end - walk.start ? walk.start + rel : NaN;
  }
  function positionAtFolded(walk, tod, out) {
    const time = foldedTime(walk, tod);
    return Number.isNaN(time) ? null : positionAt(walk, time, out);
  }

  // Where a route's line must break: out[i] = 1 when the hop from ping i-1 to ping i cannot be a walker (faster than 25 km/h, or a jump over 400 m),
  // so the map draws a gap there instead of a long straight line or a dark scribble. wt: { t, lat, lng, n } from buildWalkTimes.
  const MAX_HOP_SPEED_MS = 25 / 3.6;
  const MAX_HOP_M = 400;
  function implausibleHops(wt) {
    const out = new Uint8Array(wt.n);
    for (let i = 1; i < wt.n; i += 1) {
      const d = metres(wt.lat[i - 1], wt.lng[i - 1], wt.lat[i], wt.lng[i]);
      const seconds = Math.max(1, (wt.t[i] - wt.t[i - 1]) / 1000);
      if (d > MAX_HOP_M || d / seconds > MAX_HOP_SPEED_MS) out[i] = 1;
    }
    return out;
  }

  // ---- Trees reported in the wrong place (the `moved` rows of GET /api/admin/reports) ----
  const MOVED_MAX_ROWS = 2000;

  function mercatorY(lat) {
    const rad = clampNumber(lat, -85, 85) * Math.PI / 180;
    return -Math.log(Math.tan(Math.PI / 4 + rad / 2)) * 180 / Math.PI;
  }

  // Raw rows -> rows the map can draw: only rows with both positions, whole-number counts, a distance (worked out when the server's is
  // missing) and the two spots already projected to world units (wax/way listed, wbx/wby reported), so drawing does no maths per row but a scale and an offset.
  function normaliseMovedRows(rows) {
    const out = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r || typeof r.target !== "string" || !r.target) continue;
      const tlat = Number(r.tlat); const tlon = Number(r.tlon); const lat = Number(r.lat); const lon = Number(r.lon);
      if (![tlat, tlon, lat, lon].every(Number.isFinite) || r.tlat == null || r.tlon == null || r.lat == null || r.lon == null) continue;
      if (Math.abs(tlat) > 90 || Math.abs(lat) > 90 || Math.abs(tlon) > 180 || Math.abs(lon) > 180) continue;
      const d = Number(r.d);
      out.push({
        target: r.target, tag: typeof r.tag === "string" ? r.tag.trim() : "",
        tlat, tlon, lat, lon,
        n: Math.max(0, Math.floor(Number(r.n)) || 0), mv: Math.max(0, Math.floor(Number(r.mv)) || 0), t: Number(r.t) || 0,
        d: r.d != null && Number.isFinite(d) && d >= 0 ? d : metres(tlat, tlon, lat, lon),
        wax: tlon, way: mercatorY(tlat), wbx: lon, wby: mercatorY(lat),
      });
      if (out.length >= MOVED_MAX_ROWS) break;
    }
    return out;
  }

  // A new array: "distance" = furthest first, "recent" = newest first; ties break on the register id so the order never shuffles.
  function orderMoved(rows, order) {
    const key = order === "recent" ? "t" : "d";
    return (rows || []).slice().sort((a, b) => (b[key] - a[key]) || (b.d - a.d) || (a.target < b.target ? -1 : a.target > b.target ? 1 : 0));
  }

  // The box around every listed and reported spot (world units, ready for a fit), or null with no rows.
  function movedWorldBox(rows) {
    if (!rows || !rows.length) return null;
    const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const r of rows) {
      box.minX = Math.min(box.minX, r.wax, r.wbx); box.maxX = Math.max(box.maxX, r.wax, r.wbx);
      box.minY = Math.min(box.minY, r.way, r.wby); box.maxY = Math.max(box.maxY, r.way, r.wby);
    }
    return box;
  }

  // The zoom and pan that put a world box in the middle of the canvas, clear of the edges.
  // base: the map's fit at zoom 1 and no pan { scale, tx, ty }; the screen position is  s = base * zoom + c * (1 - zoom) + pan  (c = canvas centre).
  function viewportForBox(box, size, base, limits) {
    const pad = Math.max(48, Math.min(size.width, size.height) * 0.08);
    const rangeX = Math.max(box.maxX - box.minX, 1e-6) * base.scale;
    const rangeY = Math.max(box.maxY - box.minY, 1e-6) * base.scale;
    const zoom = clampNumber(Math.min((size.width - pad * 2) / rangeX, (size.height - pad * 2) / rangeY), limits.min, limits.max);
    const cx = size.width / 2; const cy = size.height / 2;
    const midX = ((box.minX + box.maxX) / 2) * base.scale + base.tx;
    const midY = ((box.minY + box.maxY) / 2) * base.scale + base.ty;
    return { zoom, panX: cx - (midX * zoom + cx * (1 - zoom)), panY: cy - (midY * zoom + cy * (1 - zoom)) };
  }

  // Tap hit test over the drawn lines (canvas pixels): the nearest row whose line, or either end, is within `reach`; or null.
  // fit: the map's { scale, tx, ty }. Allocates nothing per row.
  function nearestMovedAt(rows, fit, x, y, reach) {
    let best = null;
    let bestDistance = Infinity;
    for (const r of rows || []) {
      const distance = pointSegmentDistance(x, y, r.wax * fit.scale + fit.tx, r.way * fit.scale + fit.ty, r.wbx * fit.scale + fit.tx, r.wby * fit.scale + fit.ty);
      if (distance <= reach && distance < bestDistance) { best = r; bestDistance = distance; }
    }
    return best;
  }


  // After the time frame changes: keep a replay's playhead inside the new span (the span's start when it fell outside); null stays null.
  function clampHead(head, span) {
    if (head == null || !span) return head;
    return head >= span.lo && head <= span.hi ? head : span.lo;
  }

  // Counts of instants per equal bin across [from, to]; instants outside it are ignored.
  function histogram(times, from, to, bins) {
    const counts = new Array(bins).fill(0);
    const span = to - from;
    if (!(span > 0)) return counts;
    for (const t of times) {
      if (t < from || t > to) continue;
      counts[Math.min(bins - 1, Math.floor(((t - from) / span) * bins))] += 1;
    }
    return counts;
  }

  const api = { hashString, colourForUid, aggregatePlaces, bubbleRadius, inRange, filterByRange, timeOfDayMs, buildWalkTimes, indexAtOrBefore, positionAt, trailRange, foldedTime, positionAtFolded, histogram, DAY_MS, splitWalks, implausibleHops, clampHead, pinchViewport, pointSegmentDistance, nearestTrackAt, summariseTrack, formatDuration, formatDistance, WINDOW_OPTIONS, DEFAULT_WINDOW, normaliseWindow, windowPhrase, windowShort, windowAttempts, onlyBeta, normaliseMovedRows, orderMoved, movedWorldBox, viewportForBox, nearestMovedAt };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.AdminTools = api;
})(typeof window !== "undefined" ? window : globalThis);
