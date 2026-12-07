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

  // tracks: [{ uid, points: [{x, y}, ...] }] in canvas pixels. Returns the closest track within tolerance as
  // { uid, walk, distance, index, t } (walk is the track's own `walk` field, if any): index is the segment's first point and t how far along it (0..1) the tap was nearest; or null.
  function nearestTrackAt(tracks, x, y, tolerance) {
    let best = null;
    for (const track of tracks) {
      const pts = track.points;
      for (let i = 0; i < pts.length; i += 1) {
        const a = pts[i];
        const b = pts[i + 1] || a;
        const { t, distance } = segmentProjection(x, y, a.x, a.y, b.x, b.y);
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

  const api = { splitWalks, pinchViewport, pointSegmentDistance, nearestTrackAt, summariseTrack, formatDuration, formatDistance, WINDOW_OPTIONS, DEFAULT_WINDOW, normaliseWindow, windowPhrase, windowShort, windowAttempts, onlyBeta, normaliseMovedRows, orderMoved, movedWorldBox, viewportForBox, nearestMovedAt };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.AdminTools = api;
})(typeof window !== "undefined" ? window : globalThis);
