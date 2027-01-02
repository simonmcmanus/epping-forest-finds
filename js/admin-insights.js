// Pure analytics for the admin Insights landing page: period comparison, KPIs, punchcard, funnel, places and people.
// No DOM, state or app globals, and nothing reads the clock: every time-sensitive function takes an explicit `now` (ms).
// Loaded after navigation-metrics.js and admin-tools.js. Works as a classic <script> (AdminInsights global) and via require().
// Days are local calendar days (YYYY-MM-DD), the same convention as groupActivityByDay.
(function (root) {
  const hasModule = typeof module !== "undefined" && module.exports;
  const nav = hasModule ? require("./navigation-metrics.js") : root;
  const tools = hasModule ? require("./admin-tools.js") : root.AdminTools;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const DEFAULT_ALL_HISTORY_DAYS = 30;
  const JOURNEY_MATCH_M = 30;
  const MAX_DAYS = 4000;

  const pad = (n, w = 2) => String(n).padStart(w, "0");
  const dayKeyOf = (t) => { const d = new Date(t); return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const timeOf = (ts) => Date.parse(ts);
  const finite = (v) => typeof v === "number" ? Number.isFinite(v) : (v != null && v !== "" && Number.isFinite(Number(v)));

  // Events with a readable time and a user, as { e, t, uid }.
  function timed(list) {
    const out = [];
    for (const e of list || []) {
      if (!e || e.uid == null) continue;
      const t = timeOf(e.ts);
      if (Number.isFinite(t)) out.push({ e, t, uid: e.uid });
    }
    return out;
  }

  function dayRange(firstDay, lastDay) {
    const [y0, m0, d0] = firstDay.split("-").map(Number);
    const days = [];
    for (let i = 0; i < MAX_DAYS; i++) {
      const day = dayKeyOf(new Date(y0, m0 - 1, d0 + i).getTime());
      days.push(day);
      if (day >= lastDay) break;
    }
    return days;
  }

  // Every local day from the first to the last day that has a ping or tap (zero-filled), like groupActivityByDay.
  function loadedDays(locations, clicks) {
    let min = Infinity;
    let max = -Infinity;
    for (const { t } of [...timed(locations), ...timed(clicks)]) { if (t < min) min = t; if (t > max) max = t; }
    return Number.isFinite(min) ? dayRange(dayKeyOf(min), dayKeyOf(max)) : [];
  }

  // Compare the latest half of the loaded window with the half before it. null windowDays (all history) uses 30 + 30 days.
  function comparisonPeriods({ windowDays, now }) {
    const total = Number.isFinite(windowDays) && windowDays > 0 ? windowDays : DEFAULT_ALL_HISTORY_DAYS * 2;
    const days = total / 2;
    const half = days * DAY_MS;
    return {
      current: { start: now - half, end: now },
      previous: { start: now - 2 * half, end: now - half },
      days,
    };
  }

  // "15 days", "1 day", "12 hours": the length of one comparison period, for headline sentences.
  function periodLabel(days) {
    if (!Number.isFinite(days) || days <= 0) return "";
    if (days < 1) { const h = Math.round(days * 24 * 10) / 10; return `${h} ${h === 1 ? "hour" : "hours"}`; }
    const d = Math.round(days * 10) / 10;
    return `${d} ${d === 1 ? "day" : "days"}`;
  }

  // Walks per user (30-minute gap rule from splitWalks) with their times.
  function walksByUid(locations) {
    const byUid = new Map();
    for (const { e, uid } of timed(locations)) {
      if (!Number.isFinite(Number(e.lat)) || !Number.isFinite(Number(e.lng)) || e.lat == null || e.lng == null) continue;
      if (!byUid.has(uid)) byUid.set(uid, []);
      byUid.get(uid).push(e);
    }
    const out = new Map();
    for (const [uid, pings] of byUid) {
      out.set(uid, tools.splitWalks(pings).map((w) => {
        const startT = timeOf(w[0].ts);
        const endT = timeOf(w[w.length - 1].ts);
        const track = tools.summariseTrack(w);
        return {
          uid, start: w[0].ts, end: w[w.length - 1].ts, startT, endT, pings: w.length,
          distanceM: track ? track.distanceM : 0, minutes: (endT - startT) / 60000,
        };
      }));
    }
    return out;
  }

  const allWalks = (locations) => [...walksByUid(locations).values()].flat();

  function median(values) {
    const v = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!v.length) return null;
    const mid = v.length >> 1;
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  }

  const changeOf = (value, previous) =>
    Number.isFinite(value) && Number.isFinite(previous) && previous !== 0 ? (value - previous) / previous : null;

  // People active within a period split by whether the loaded data first saw them in it (new) or on an earlier day (returning).
  function segmentsIn(events, firstT, inPeriod) {
    const active = new Set();
    const firstInPeriod = new Map();
    for (const { t, uid } of events) {
      if (!inPeriod(t)) continue;
      active.add(uid);
      if (!firstInPeriod.has(uid) || t < firstInPeriod.get(uid)) firstInPeriod.set(uid, t);
    }
    const isNew = new Set();
    const returning = new Set();
    for (const uid of active) {
      if (inPeriod(firstT.get(uid))) isNew.add(uid);
      if (dayKeyOf(firstT.get(uid)) < dayKeyOf(firstInPeriod.get(uid))) returning.add(uid);
    }
    return { active, new: isNew, returning };
  }

  // The people behind the Overview tiles for the latest comparison period: active, new and returning uids.
  function peopleSegments({ locations, clicks, windowDays, now }) {
    const periods = comparisonPeriods({ windowDays, now });
    const events = [...timed(locations), ...timed(clicks)];
    const firstT = new Map();
    for (const { t, uid } of events) if (!firstT.has(uid) || t < firstT.get(uid)) firstT.set(uid, t);
    const seg = segmentsIn(events, firstT, (t) => t >= periods.current.start && t <= periods.current.end);
    return { ...seg, periodDays: periods.days };
  }

  function overviewKpis({ locations, clicks, journeys, windowDays, now }) {
    const periods = comparisonPeriods({ windowDays, now });
    const events = [...timed(locations), ...timed(clicks)];
    const firstT = new Map();
    for (const { t, uid } of events) if (!firstT.has(uid) || t < firstT.get(uid)) firstT.set(uid, t);
    const inP = (t, p, last) => t >= p.start && (last ? t <= p.end : t < p.end);
    const walks = allWalks(locations);
    const taps = timed(clicks);
    const done = (journeys || []).filter((j) => j && j.arrived && Number.isFinite(timeOf(j.arrivedAt)));

    function figures(p, last) {
      const { active, new: newSet, returning: retSet } = segmentsIn(events, firstT, (t) => inP(t, p, last));
      const newPeople = newSet.size;
      const returning = retSet.size;
      const periodWalks = walks.filter((w) => inP(w.startT, p, last));
      return {
        activePeople: active.size,
        newPeople,
        returningShare: active.size ? returning / active.size : null,
        walks: periodWalks.length,
        taps: taps.filter((x) => inP(x.t, p, last)).length,
        journeysCompleted: done.filter((j) => inP(timeOf(j.arrivedAt), p, last)).length,
        medianWalkMinutes: median(periodWalks.map((w) => w.minutes)),
      };
    }
    const cur = figures(periods.current, true);
    const prev = figures(periods.previous, false);

    const days = loadedDays(locations, clicks);
    const index = new Map(days.map((d, i) => [d, i]));
    const zeros = () => days.map(() => 0);
    const bump = (series, t) => { const i = index.get(dayKeyOf(t)); if (i != null) series[i]++; };
    const activeSets = days.map(() => new Set());
    const spark = { activePeople: zeros(), newPeople: zeros(), walks: zeros(), taps: zeros(), journeysCompleted: zeros() };
    for (const { t, uid } of events) { const i = index.get(dayKeyOf(t)); if (i != null) activeSets[i].add(uid); }
    activeSets.forEach((s, i) => { spark.activePeople[i] = s.size; });
    for (const t of firstT.values()) bump(spark.newPeople, t);
    for (const w of walks) bump(spark.walks, w.startT);
    for (const x of taps) bump(spark.taps, x.t);
    for (const j of done) bump(spark.journeysCompleted, timeOf(j.arrivedAt));

    const result = { periods, days };
    for (const key of Object.keys(cur)) {
      result[key] = { value: cur[key], previous: prev[key], change: changeOf(cur[key], prev[key]), spark: spark[key] || [] };
    }
    return result;
  }

  // Per local day (zero-filled): people on their first ever active day vs people who had been active on an earlier day.
  function dailyPeople({ locations, clicks }) {
    const events = [...timed(locations), ...timed(clicks)];
    const days = loadedDays(locations, clicks);
    const first = new Map();
    for (const { t, uid } of events) { const d = dayKeyOf(t); if (!first.has(uid) || d < first.get(uid)) first.set(uid, d); }
    const perDay = new Map(days.map((d) => [d, { newP: new Set(), retP: new Set() }]));
    for (const { t, uid } of events) {
      const d = dayKeyOf(t);
      (first.get(uid) === d ? perDay.get(d).newP : perDay.get(d).retP).add(uid);
    }
    return days.map((day) => ({ day, newPeople: perDay.get(day).newP.size, returningPeople: perDay.get(day).retP.size }));
  }

  // 7x24 matrix [weekday Mon=0..Sun=6][local hour]: distinct people active in that slot across the loaded window
  // (a person counts once per slot however many weeks they were active in it).
  function activityPunchcard({ locations, clicks }) {
    const slots = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => new Set()));
    for (const { t, uid } of [...timed(locations), ...timed(clicks)]) {
      const d = new Date(t);
      slots[(d.getDay() + 6) % 7][d.getHours()].add(uid);
    }
    const matrix = slots.map((row) => row.map((set) => set.size));
    let max = 0;
    let busiestSlot = null;
    for (let w = 0; w < 7; w++) for (let h = 0; h < 24; h++) {
      if (matrix[w][h] > max) { max = matrix[w][h]; busiestSlot = { weekday: w, hour: h, value: max }; }
    }
    return { matrix, max, busiestSlot };
  }

  function engagementFunnel({ locations, clicks, journeys }) {
    const seen = new Set();
    const tapped = new Set();
    const started = new Set();
    const arrived = new Set();
    for (const { uid } of timed(locations)) seen.add(uid);
    for (const { uid } of timed(clicks)) { seen.add(uid); tapped.add(uid); }
    for (const j of journeys || []) {
      if (!j || j.uid == null) continue;
      seen.add(j.uid); started.add(j.uid);
      if (j.arrived) arrived.add(j.uid);
    }
    const steps = [
      ["opened", "Shared usage data", seen], ["tapped", "Tapped a place", tapped],
      ["started", "Started directions", started], ["arrived", "Arrived", arrived],
    ];
    return steps.map(([key, label, set]) => ({ key, label, people: set.size, shareOfFirst: seen.size ? set.size / seen.size : 0 }));
  }

  // Same key as admin.js clickTargetKey.
  function placeKey(click) {
    if (!click || typeof click !== "object") return "";
    const type = click.itemType || click.type || "unknown";
    const id = click.itemId || click.itemName || `${click.targetLat || click.lat || ""},${click.targetLng || click.lng || ""}`;
    return `${type}:${id}`;
  }

  function aggregatePlaces(clicks) {
    const places = new Map();
    for (const { e, t, uid } of timed(clicks)) {
      const key = placeKey(e);
      let p = places.get(key);
      if (!p) {
        p = { key, name: null, type: e.itemType || "unknown", taps: 0, uids: new Set(), lastT: -Infinity, lastTs: null,
          lat: null, lng: null, itemIds: new Set(), coordT: -Infinity, nameT: -Infinity, journeysStarted: 0, journeysArrived: 0 };
        places.set(key, p);
      }
      p.taps++;
      p.uids.add(uid);
      if (e.itemId) p.itemIds.add(String(e.itemId));
      if (t >= p.lastT) { p.lastT = t; p.lastTs = e.ts; }
      const name = e.itemName || e.itemId;
      if (name && t >= p.nameT) { p.name = String(name); p.nameT = t; }
      if (finite(e.targetLat) && finite(e.targetLng) && t >= p.coordT) { p.lat = Number(e.targetLat); p.lng = Number(e.targetLng); p.coordT = t; }
    }
    return places;
  }

  // Journey -> place: by navId (or target id) equal to a tap's itemId, else the nearest place within 30 m of the target.
  function attachJourneys(places, journeys) {
    const matched = new Map();
    const list = [...places.values()];
    const byItemId = new Map();
    for (const p of list) for (const id of p.itemIds) if (!byItemId.has(id)) byItemId.set(id, p);
    for (const j of journeys || []) {
      if (!j || !Number.isFinite(timeOf(j.startedAt))) continue;
      const id = j.navId ?? (j.target && j.target.id) ?? null;
      let hit = id != null ? byItemId.get(String(id)) || null : null;
      if (!hit && j.target && finite(j.target.targetLat) && finite(j.target.targetLng)) {
        let best = JOURNEY_MATCH_M;
        for (const p of list) {
          if (p.lat == null) continue;
          const d = nav.haversineMetres(p.lat, p.lng, Number(j.target.targetLat), Number(j.target.targetLng));
          if (d <= best) { best = d; hit = p; }
        }
      }
      if (!hit) continue;
      hit.journeysStarted++;
      if (j.arrived) hit.journeysArrived++;
      if (!matched.has(hit.key)) matched.set(hit.key, []);
      matched.get(hit.key).push(j);
    }
    return matched;
  }

  const placeRow = (p) => ({
    key: p.key, name: p.name || "Unknown target", type: p.type, taps: p.taps, people: p.uids.size,
    journeysStarted: p.journeysStarted, journeysArrived: p.journeysArrived, lastTs: p.lastTs, lat: p.lat, lng: p.lng,
  });
  const byTaps = (a, b) => b.taps - a.taps || b.people - a.people || (timeOf(b.lastTs) - timeOf(a.lastTs)) || a.name.localeCompare(b.name);

  function topPlaces({ clicks, journeys, limit } = {}) {
    const places = aggregatePlaces(clicks);
    attachJourneys(places, journeys);
    const rows = [...places.values()].map(placeRow).sort(byTaps);
    return Number.isFinite(limit) ? rows.slice(0, Math.max(0, limit)) : rows;
  }

  function peopleTable({ locations, clicks, journeys } = {}) {
    const rows = new Map();
    const row = (uid) => {
      if (!rows.has(uid)) rows.set(uid, { uid, firstT: Infinity, lastT: -Infinity, days: new Set(), walks: 0, minutes: 0, distanceM: 0, taps: 0, journeysStarted: 0, journeysArrived: 0, beta: false });
      return rows.get(uid);
    };
    const see = (r, t, e) => {
      if (t < r.firstT) r.firstT = t;
      if (t > r.lastT) r.lastT = t;
      if (e && e.beta === true) r.beta = true;
    };
    const stamps = new Map();
    const note = (r, t, ts) => {
      const s = stamps.get(r.uid) || { first: null, last: null };
      if (!s.first || t < s.first.t) s.first = { t, ts };
      if (!s.last || t >= s.last.t) s.last = { t, ts };
      stamps.set(r.uid, s);
    };
    for (const { e, t, uid } of timed(locations)) { const r = row(uid); see(r, t, e); r.days.add(dayKeyOf(t)); note(r, t, e.ts); }
    for (const { e, t, uid } of timed(clicks)) { const r = row(uid); see(r, t, e); r.days.add(dayKeyOf(t)); r.taps++; note(r, t, e.ts); }
    for (const j of journeys || []) {
      const t = j ? timeOf(j.startedAt) : NaN;
      if (!j || j.uid == null || !Number.isFinite(t)) continue;
      const r = row(j.uid);
      r.journeysStarted++;
      if (j.arrived) r.journeysArrived++;
      note(r, t, j.startedAt);
    }
    for (const [uid, walks] of walksByUid(locations)) {
      const r = rows.get(uid);
      r.walks = walks.length;
      for (const w of walks) { r.minutes += w.minutes; r.distanceM += w.distanceM; }
    }
    return [...rows.values()].map((r) => {
      const s = stamps.get(r.uid);
      return {
        uid: r.uid, firstSeen: s.first.ts, lastSeen: s.last.ts, activeDays: r.days.size, walks: r.walks, minutes: r.minutes,
        distanceM: r.distanceM, taps: r.taps, journeysStarted: r.journeysStarted, journeysArrived: r.journeysArrived, beta: r.beta,
      };
    }).sort((a, b) => timeOf(b.lastSeen) - timeOf(a.lastSeen) || String(a.uid).localeCompare(String(b.uid)));
  }

  // null when the uid has no events.
  function personProfile(uid, { locations, clicks, journeys } = {}) {
    const mine = (list) => (list || []).filter((e) => e && e.uid === uid);
    const locs = mine(locations);
    const taps = mine(clicks);
    const js = mine(journeys);
    const row = peopleTable({ locations: locs, clicks: taps, journeys: js })[0];
    if (!row) return null;
    const days = new Map();
    const dayRow = (day) => { if (!days.has(day)) days.set(day, { day, pings: 0, taps: 0 }); return days.get(day); };
    for (const { t } of timed(locs)) dayRow(dayKeyOf(t)).pings++;
    for (const { t } of timed(taps)) dayRow(dayKeyOf(t)).taps++;
    const walks = (walksByUid(locs).get(uid) || []).map((w) => ({ start: w.start, end: w.end, pings: w.pings, distanceM: w.distanceM, minutes: w.minutes }));
    const places = topPlaces({ clicks: taps }).map((p) => ({ key: p.key, name: p.name, type: p.type, taps: p.taps, lastTs: p.lastTs }));
    const sortedJourneys = js.filter((j) => Number.isFinite(timeOf(j.startedAt))).sort((a, b) => timeOf(a.startedAt) - timeOf(b.startedAt));
    return { row, byDay: [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1)), walks, places, journeys: sortedJourneys };
  }

  // null for a key with no taps.
  function placeProfile(key, { clicks, journeys } = {}) { // locations accepted for symmetry, not needed
    const places = aggregatePlaces(clicks);
    const matched = attachJourneys(places, journeys);
    const p = places.get(key);
    if (!p) return null;
    const mine = timed(clicks).filter((x) => placeKey(x.e) === key);
    const days = new Map();
    const people = new Map();
    for (const { e, t, uid } of mine) {
      const d = dayKeyOf(t);
      if (!days.has(d)) days.set(d, { day: d, taps: 0, uids: new Set() });
      const dr = days.get(d);
      dr.taps++; dr.uids.add(uid);
      const pr = people.get(uid) || { uid, taps: 0, lastTs: e.ts, lastT: t };
      pr.taps++;
      if (t >= pr.lastT) { pr.lastT = t; pr.lastTs = e.ts; }
      people.set(uid, pr);
    }
    return {
      summary: placeRow(p),
      byDay: [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1)).map((d) => ({ day: d.day, taps: d.taps, people: d.uids.size })),
      people: [...people.values()].sort((a, b) => b.taps - a.taps || b.lastT - a.lastT).map((x) => ({ uid: x.uid, taps: x.taps, lastTs: x.lastTs })),
      recent: [...mine].sort((a, b) => b.t - a.t).slice(0, 20).map(({ e }) => ({ uid: e.uid, ts: e.ts, source: e.source ?? null })),
      journeys: matched.get(key) || [],
    };
  }

  const WEEKDAYS = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
  function hourLabel(h) {
    if (h === 0) return "midnight";
    if (h === 12) return "noon";
    return h < 12 ? `${h}am` : `${h - 12}pm`;
  }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function headlineInsights({ kpis, punchcard, topPlaces: places, funnel, periodLabel: label } = {}) {
    const out = [];
    const change = kpis && kpis.activePeople ? kpis.activePeople.change : null;
    if (Number.isFinite(change)) {
      const pct = Math.round(Math.abs(change) * 100);
      const vs = `on the previous ${label || "period"}`;
      const { value, previous } = kpis.activePeople;
      // A percentage on a base of a few people overstates a tiny change, so say it in counts.
      if (pct !== 0 && Number.isFinite(value) && Number.isFinite(previous) && previous < 5) {
        out.push(`${plural(value, "active person", "active people")}, ${change > 0 ? "up" : "down"} from ${previous} in the previous ${label || "period"}.`);
      } else out.push(pct === 0 ? `Active people unchanged ${vs}.` : `Active people ${change > 0 ? "up" : "down"} ${pct}% ${vs}.`);
    }
    const slot = punchcard && punchcard.busiestSlot;
    if (slot && slot.value > 0) out.push(`Busiest time: ${WEEKDAYS[slot.weekday]} around ${hourLabel(slot.hour)}.`);
    const top = places && places[0];
    if (top && top.taps > 0) out.push(`Most tapped: ${top.name} (${plural(top.taps, "tap", "taps")} from ${plural(top.people, "person", "people")}).`);
    const started = (funnel || []).find((s) => s.key === "started");
    const arrived = (funnel || []).find((s) => s.key === "arrived");
    if (started && arrived && started.people > 0) {
      const tenths = Math.round((arrived.people / started.people) * 10);
      out.push(tenths >= 10 ? "Everyone who started directions arrived."
        : tenths <= 0 ? "Nobody who started directions arrived."
          : `${tenths} in 10 people who started directions arrived.`);
    }
    return out.slice(0, 4);
  }

  // App errors (app_error events) grouped by what went wrong and where: the same message, script, line and column
  // are one row. Screens, devices and versions are those it was seen on; `people` counts devices. Newest first.
  function summariseErrors(events) {
    const rows = new Map();
    for (const { e, t, uid } of timed(events)) {
      if (typeof e.message !== "string" || !e.message) continue;
      const source = e.source || "other";
      const key = JSON.stringify([e.message, source, e.line || null, e.column || null]);
      let row = rows.get(key);
      if (!row) {
        row = { message: e.message, source, line: e.line || null, column: e.column || null, screens: new Set(), devices: new Set(), versions: new Set(), uids: new Set(), times: 0, lastSeen: t };
        rows.set(key, row);
      }
      row.times += 1;
      row.uids.add(uid);
      row.screens.add(e.screen || "other");
      row.devices.add(e.device || "other");
      if (e.appVersion) row.versions.add(e.appVersion);
      if (t > row.lastSeen) row.lastSeen = t;
    }
    return [...rows.values()]
      .map(({ uids, screens, devices, versions, lastSeen, ...row }) => ({ ...row, screens: [...screens].sort(), devices: [...devices].sort(), versions: [...versions].sort(), people: uids.size, lastSeen: new Date(lastSeen).toISOString() }))
      .sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen) || b.times - a.times || a.message.localeCompare(b.message));
  }

  // One row per search term. `searches` and `picked` count searches (a search has at most one pick counted), `noResults` the
  // searches that showed nothing, `resultCount` is what the newest one showed, `people` the devices that searched it.
  function summariseSearches(events) {
    const rows = new Map();
    for (const { e, t, uid } of timed(events)) {
      if (typeof e.query !== "string" || !e.query || (e.type !== "search" && e.type !== "search_pick")) continue;
      let row = rows.get(e.query);
      if (!row) { row = { query: e.query, searches: 0, picks: 0, noResults: 0, resultCount: 0, at: -Infinity, uids: new Set() }; rows.set(e.query, row); }
      if (e.type === "search_pick") { row.picks += 1; continue; }
      row.searches += 1;
      row.uids.add(uid);
      const count = Number(e.resultCount) || 0;
      if (!count) row.noResults += 1;
      if (t >= row.at) { row.at = t; row.resultCount = count; }
    }
    return [...rows.values()]
      .filter((r) => r.searches > 0)
      .map(({ picks, uids, at, ...row }) => ({ ...row, picked: Math.min(picks, row.searches), people: uids.size }))
      .sort((a, b) => b.searches - a.searches || b.people - a.people || a.query.localeCompare(b.query));
  }

  // One row per tree tag number searched: lookups, people, and whether the newest lookup matched a tree. Most looked up first.
  function summariseTags(events) {
    const rows = new Map();
    for (const { e, t, uid } of timed(events)) {
      if (e.type !== "tag" || typeof e.tagNumber !== "string" || !e.tagNumber) continue;
      let row = rows.get(e.tagNumber);
      if (!row) { row = { tagNumber: e.tagNumber, lookups: 0, matched: false, at: -Infinity, uids: new Set() }; rows.set(e.tagNumber, row); }
      row.lookups += 1;
      row.uids.add(uid);
      if (t >= row.at) { row.at = t; row.matched = e.matched === true; }
    }
    return [...rows.values()]
      .map(({ uids, at, ...row }) => ({ ...row, people: uids.size }))
      .sort((a, b) => b.lookups - a.lookups || b.people - a.people || Number(a.tagNumber) - Number(b.tagNumber));
  }

  // One row per feature and value: how often, and by how many devices. Grouped by feature, most used first.
  function summariseFeatures(events) {
    const rows = new Map();
    const totals = new Map();
    for (const { e, uid } of timed(events)) {
      if (e.type !== "feature" || !e.feature || !e.value) continue;
      const key = JSON.stringify([e.feature, e.value]);
      let row = rows.get(key);
      if (!row) { row = { feature: e.feature, value: e.value, count: 0, uids: new Set() }; rows.set(key, row); }
      row.count += 1;
      row.uids.add(uid);
      totals.set(e.feature, (totals.get(e.feature) || 0) + 1);
    }
    return [...rows.values()]
      .map(({ uids, ...row }) => ({ ...row, people: uids.size }))
      .sort((a, b) => totals.get(b.feature) - totals.get(a.feature) || a.feature.localeCompare(b.feature) || b.count - a.count || a.value.localeCompare(b.value));
  }

  // Walk visibility: one row per walk id from the walk_open, walk_start, walk_stage and walk_complete events.
  // `opened`, `started` and `completed` count events (attempts, not people); `people` is the devices that started the walk.
  // `completionRate` is completed / started as 0..1, capped at 1 (a walk started before the window can complete inside
  // it), or null when nothing started in the window. `avgStagesReached` is the mean, over the devices that reached a stop,
  // of the furthest stop reached (1-based), or null; `stageCount` is the walk's stop count on its newest event.
  // `knownIds` (a Set of the ids in data/walks.json) drops any other id, so an invented id adds no row; null keeps every id.
  // `names` maps a walk id to its title; the id stands in when it has none. Newest-first ties break on name.
  function summariseWalks(events, { names = {}, knownIds = null } = {}) {
    const usable = knownIds && knownIds.size > 0; // an empty list is treated as unreadable, so every id shows
    const byWalk = new Map();
    for (const e of events || []) {
      if (!e || typeof e.walkId !== "string" || !e.walkId) continue;
      if (usable && !knownIds.has(e.walkId)) continue;
      if (e.type !== "walk_open" && e.type !== "walk_start" && e.type !== "walk_stage" && e.type !== "walk_complete") continue;
      let w = byWalk.get(e.walkId);
      if (!w) { w = { walkId: e.walkId, opened: 0, started: 0, completed: 0, starters: new Set(), furthest: new Map(), stageCount: null, stageCountAt: -Infinity }; byWalk.set(e.walkId, w); }
      if (e.type === "walk_open") { w.opened += 1; continue; }
      if (e.type === "walk_start") { w.started += 1; if (e.uid != null) w.starters.add(e.uid); }
      if (e.type === "walk_complete") w.completed += 1;
      const at = timeOf(e.ts);
      if (finite(e.stageCount) && Number(e.stageCount) > 0 && (Number.isFinite(at) ? at : 0) >= w.stageCountAt) { w.stageCount = Number(e.stageCount); w.stageCountAt = Number.isFinite(at) ? at : 0; }
      if (e.type !== "walk_complete" && finite(e.stageIndex) && e.uid != null) w.furthest.set(e.uid, Math.max(w.furthest.get(e.uid) || 0, Number(e.stageIndex) + 1));
    }
    const rows = [...byWalk.values()].map((w) => {
      const reached = [...w.furthest.values()];
      return {
        walkId: w.walkId,
        name: (names && typeof names[w.walkId] === "string" && names[w.walkId]) || w.walkId,
        opened: w.opened,
        started: w.started,
        completed: w.completed,
        completionRate: w.started > 0 ? Math.min(1, w.completed / w.started) : null,
        people: w.starters.size,
        avgStagesReached: reached.length ? reached.reduce((a, b) => a + b, 0) / reached.length : null,
        stageCount: w.stageCount,
      };
    });
    return rows.sort((a, b) => (b.started - a.started) || (b.completed - a.completed) || (b.opened - a.opened) || a.name.localeCompare(b.name));
  }

  const api = {
    comparisonPeriods, periodLabel, overviewKpis, dailyPeople, activityPunchcard, peopleSegments, engagementFunnel, placeKey, topPlaces,
    peopleTable, personProfile, placeProfile, headlineInsights, hourLabel, summariseErrors, summariseWalks, summariseSearches, summariseTags, summariseFeatures,
  };
  if (hasModule) module.exports = api;
  root.AdminInsights = api;
})(typeof window !== "undefined" ? window : globalThis);
