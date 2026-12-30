// Epping Forest Finds — the panel for a bus, a bus stop or a train, and the departure times that count down
// (spec/spec-data-rendering.md, "Bus, stop and train panel"). It asks TfL nothing itself: the pollers of
// js/tfl-live-buses.js and js/tfl-live-trains.js, run by js/places-map.js, hold what was last answered, and each second
// this works out from it how long is left.
//
// A classic script loaded after js/tfl-live-buses.js and before js/places-map.js (see app.html).
(function (root) {
  // A prediction older than this says nothing (as in js/tfl-live-trains.js).
  const STALE_S = 120;
  // It was due this long ago: it has gone.
  const GONE_S = -30;
  const DUE_S = 30;
  const TICK_MS = 1000;
  const REFRESH_MS = 60000;

  // Ages are measured by TfL's clock, not the phone's (js/tfl-live-trains.js).
  const serverNow = (answer, now) => (root.TflLiveTrains || require("./tfl-live-trains.js")).serverNow(answer, now);
  const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const station = (name) => String(name || "").replace(/ \(London\)/, "").replace(/ (Underground|Rail) Station$/, "");
  const LINES = { central: "Central line", weaver: "Weaver line", suffragette: "Suffragette line" };

  // What a departures row says when `seconds` are left.
  function when(seconds) {
    const due = seconds <= DUE_S;
    return { due, time: due ? "Due" : `${Math.round(seconds / 60)} min` };
  }

  // The time of day, HH:MM in the phone's time zone, `seconds` after `at` (the server's time, so a phone clock that is out
  // does not move it).
  function clockAt(at, seconds) {
    const then = new Date(at + seconds * 1000);
    return [then.getHours(), then.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
  }
  // A row's time as it is written: at a bus stop the time of day the bus is expected, then how long that is.
  const timeText = (row) => (row.clock ? `${row.clock} · ${row.time}` : row.time);

  // TfL's arrivals that still say something, each with the seconds it has left now, soonest first.
  function coming(arrivals, now, keep) {
    if (!Array.isArray(arrivals)) return [];
    const at = serverNow(arrivals, now);
    return arrivals.flatMap((item) => {
      if (!item || !Number.isFinite(item.timeToStation) || !keep(item)) return [];
      const age = Math.max(0, (at - Date.parse(item.timestamp)) / 1000) || 0;
      const seconds = item.timeToStation - age;
      return age > STALE_S || seconds < GONE_S ? [] : [{ ...item, seconds }];
    }).sort((a, b) => a.seconds - b.seconds);
  }

  // Every prediction of an answer is older than the stale rule: it says nothing any more.
  function tooOld(arrivals, now) {
    if (!Array.isArray(arrivals) || !arrivals.length) return false;
    const at = serverNow(arrivals, now);
    return !arrivals.some((item) => !((at - Date.parse(item && item.timestamp)) / 1000 > STALE_S));
  }

  // `state` says why there may be no rows: "loading" while the first answer is awaited, "unavailable" when there is none.
  const answered = (arrivals) => (arrivals === undefined ? "loading" : arrivals === null ? "unavailable" : "live");

  // One bus: where it goes and the stops of its way, with the time at those it has still to reach. `route` is the stops of
  // that way as the map has them ([{ stop, name, town, d }]), or null without a map, when only TfL's stops to come are
  // listed. `reached` is how far along the way the bus is drawn: the stops it has passed are then left out, all but the one
  // it is due at. Undefined where it is not on the map, and every stop is listed.
  function busView(arrivals, { line, id }, route, now, reached) {
    const mine = coming(arrivals, now, (item) => item.vehicleId === id && item.lineId === line);
    const times = new Map();
    for (const item of mine) if (!times.has(item.naptanId)) times.set(item.naptanId, item);
    const stops = route && route.length
      ? route
      : [...times.values()].map((item) => ({ stop: item.naptanId, name: item.stationName, town: null }));
    const next = stops.findIndex((s) => times.has(s.stop));
    const rows = stops.map((s, i) => {
      const item = times.get(s.stop);
      return {
        stop: s.stop,
        name: s.name || item?.stationName || s.stop,
        town: s.town || null,
        at: s.at || null,
        geo: s.geo || null,
        passed: next > 0 && i < next,
        ...(item ? when(item.seconds) : { due: false, time: "" }),
      };
    }).filter((row, i) => reached === undefined || i === next || (!row.passed && !(stops[i].d < reached)));
    const to = mine.find((item) => item.destinationName)?.destinationName || (route && route.length ? stops.at(-1).name : "");
    const state = answered(arrivals);
    return { title: `Bus ${line.toUpperCase()}`, sub: to ? `To ${station(to)}` : "", to: station(to), rows, listed: mine.length > 0, state };
  }

  // A bus stop: the buses due at it, from the routes the map follows.
  function stopView(arrivals, { stop, name }, now) {
    const due = coming(arrivals, now, (item) => item.naptanId === stop && item.vehicleId);
    const at = serverNow(arrivals, now);
    const rows = due.map((item) => ({
      line: item.lineId,
      label: item.lineName || item.lineId.toUpperCase(),
      id: item.vehicleId,
      to: station(item.destinationName || item.towards),
      ...when(item.seconds),
      clock: clockAt(at, item.seconds),
    }));
    return { title: name || due[0]?.stationName || "Bus stop", sub: "Bus stop", rows, state: answered(arrivals) };
  }

  // One Central line or Overground train: where it goes and the stations it has still to call at.
  // `id` is null for a train that is not known to be any real one: only its line is said, and that there are no times.
  function trainView(arrivals, { id, line }, now) {
    const mine = coming(arrivals, now, (item) => Boolean(id) && item.vehicleId === id && typeof item.stationName === "string");
    const seen = new Set();
    const rows = mine.flatMap((item) => {
      const name = station(item.stationName);
      if (seen.has(name)) return [];
      seen.add(name);
      return [{ name, ...when(item.seconds) }];
    });
    const named = mine.find((item) => item.towards && !/check front/i.test(item.towards))?.towards
      || mine.find((item) => item.destinationName)?.destinationName;
    const title = LINES[line || mine[0]?.lineId] || LINES.central;
    return { title, sub: named ? `To ${station(named)}` : "", rows, state: id ? answered(arrivals) : "unavailable" };
  }

  // The departures of a stop's or station's own page (netlify/functions/transport-departures.js), counted down from when
  // they were answered. `expectedArrival` is the better clock, read against the server's time (`serverTime`), unless that and
  // the count from the answer are far apart.
  function boardRows(departures, fetchedAt, now, serverTime = now) {
    return departures.flatMap((d) => {
      const passed = (now - fetchedAt) / 1000;
      const told = Number(d.minutesAway) * 60 - passed;
      const expected = (Date.parse(d.expected) - serverTime) / 1000;
      const seconds = Math.abs(expected - told) < STALE_S ? expected : told;
      if (!Number.isFinite(seconds)) return [{ ...d, time: d.due ? "Due" : `${d.minutesAway} min`, due: Boolean(d.due) }];
      if (seconds < GONE_S) return [];
      const due = (Boolean(d.due) && passed < DUE_S) || seconds <= DUE_S;
      return [{ ...d, due, time: due ? "Due" : `${Math.max(1, Math.round(seconds / 60))} min`, clock: clockAt(serverTime, seconds) }];
    });
  }

  // Draws every second while `alive()`, and with `load` fetches again once the last answer is `every` old. Nothing happens
  // while the page is hidden; on return it is drawn, and fetched if it is old, at once. Returns what stops it.
  function countdown({
    draw,
    load = null,
    alive,
    loadedAt,
    every = REFRESH_MS,
    now = () => Date.now(),
    setInterval = (run, ms) => root.setInterval(run, ms),
    clearInterval = (id) => root.clearInterval(id),
    document = root.document,
  }) {
    if (!alive()) return () => {};
    let at = loadedAt ?? now();
    let loading = false;
    let timer = 0;
    const stop = () => {
      clearInterval(timer);
      timer = 0;
      document.removeEventListener("visibilitychange", seen);
    };
    function tick() {
      if (!alive()) { stop(); return; }
      if (document.visibilityState === "hidden") return;
      draw();
      if (!load || loading || now() - at < every) return;
      loading = true;
      Promise.resolve(load()).catch(() => {}).then(() => {
        loading = false;
        at = now();
        if (timer && alive()) draw();
      });
    }
    function seen() { tick(); }
    timer = setInterval(tick, TICK_MS);
    document.addEventListener("visibilitychange", seen);
    return stop;
  }

  // --- The panel -------------------------------------------------------------------------------------------------------
  // It takes the place of the inspector's screen while it is open (css/inspector.css .inspector.is-transit); the screen
  // under it is left as it is. `host` (js/places-map.js): arrivals(kind), route(view), reached(view), go(view, row), pick(view),
  // changed() as it opens and closes, and gone() once the reader is on another screen.
  let host = null;
  let panel = null;
  // What is shown, and what it was opened from.
  let views = [];
  let stopTicking = () => {};
  let drawnHtml = "";

  const current = () => views.at(-1) || null;
  const isOpen = () => views.length > 0;
  const same = (a, b) => Boolean(a && b) && a.kind === b.kind && a.id === b.id && a.line === b.line && a.stop === b.stop;

  const NONE = {
    bus: "This bus is no longer listed.",
    stop: "No buses due in the next few minutes.",
    train: "This train is no longer listed.",
  };
  const NOTE = {
    bus: "Live from Transport for London. Times can change.",
    stop: "Buses on the routes this map follows, live from Transport for London. Times can change.",
    train: "Live from Transport for London. Times can change.",
  };
  // A bus on the map is drawn where TfL's arrival times put it, not where it is (places-map/src/buses.js). Said at the top
  // of its panel, whatever the panel has of its times.
  const ESTIMATE = "Bus position estimated from TfL arrival times at about 18 km/h, not GPS. It can lag.";
  // A bus of a route the map has no line for is not drawn: its next stop is marked instead.
  const NOT_DRAWN = "This route is not drawn on the map.";
  const leadNote = (what) => (what.kind !== "bus" ? "" : `<p class="departures-note departures-note--lead">${!what.own ? ESTIMATE : escape(what.near ? `${NOT_DRAWN} The marker is at ${what.near}, the next stop this bus is due at.` : NOT_DRAWN)}</p>`);

  const time = (row) => `<span class="departure-time${row.due ? " due" : ""}">${escape(timeText(row))}</span>`;
  // A row that leads somewhere is a button across the whole of it. `key` is which one it is, whatever place it has in the list.
  const item = (inside, { go = null, passed = false, key = "" } = {}) =>
    `<li class="departure-item${go === null ? "" : " has-go"}${passed ? " is-passed" : ""}">${go === null ? inside : `<button class="departure-go" type="button" data-row="${go}" data-key="${escape(key)}">${inside}<span class="town-row-chevron" aria-hidden="true">›</span></button>`}</li>`;

  const LOADING = "Loading live times…";
  const LOST = "Live times are not available right now.";
  // What a view says in place of its times, or "" where it has them.
  function without(kind, view) {
    if (view.rows.length && (kind !== "bus" || view.listed)) return "";
    if (view.state === "loading") return LOADING;
    if (view.state === "unavailable") return LOST;
    return NONE[kind];
  }

  function bodyHtml(kind, view) {
    const said = without(kind, view);
    if (said === LOADING) return `<p class="departures-loading">${LOADING}</p>`;
    if (said === LOST) return `<p class="departures-error">${LOST}</p>`;
    if (!view.rows.length) return `<p class="departures-empty">${said}</p>`;
    const gone = kind === "bus" && !view.listed ? `<p class="departures-empty">${NONE.bus}</p>` : "";
    const rows = view.rows.map((row, i) => {
      if (kind === "stop") {
        return item(`<span class="departure-line">${escape(row.label)}</span><span class="departure-direction">${escape(row.to)}</span>${time(row)}`, { go: i, key: `${row.line}:${row.id}` });
      }
      return item(`<span class="departure-direction">${escape(row.name)}</span>${time(row)}`, { go: kind === "bus" && row.town ? i : null, passed: row.passed, key: row.stop });
    }).join("");
    const heading = kind === "bus" ? "Stops" : kind === "stop" ? "Buses due" : "Next stations";
    return `${gone}<h3 class="detail-section-heading departures-heading">${heading}</h3>
      <ul class="departures-list${kind === "stop" ? "" : " departures-list--stops"}">${rows}</ul>
      <p class="departures-note">${NOTE[kind]}</p>`;
  }

  function viewOf(what) {
    const now = Date.now();
    const kind = what.kind === "train" ? "train" : "bus";
    // One of a route the map does not ask about has its own answer (js/places-map.js).
    const arrivals = what.own ? what.arrivals : host.arrivals(kind);
    const view = what.kind === "train" ? trainView(arrivals, what, now)
      : what.kind === "stop" ? stopView(arrivals, what, now)
        : busView(arrivals, what, host.route(what), now, host.reached?.(what));
    // A feed that has failed, or an answer too old to go by, is not one with nothing in it.
    if ((!what.own && host.lost?.(kind)) || tooOld(arrivals, now)) view.state = "unavailable";
    return view;
  }

  // Said by the screen's one live region (app.html #inspectorStatus), each time it becomes something else.
  let said = "";
  function say(text) {
    const status = root.document.getElementById("inspectorStatus");
    if (status && (text || status.textContent === said)) status.textContent = text;
    said = text;
  }

  let shown = null;
  function draw() {
    const what = current();
    if (!what) return;
    shown = viewOf(what);
    const line = `${shown.title}: ${without(what.kind, shown) || "Live times shown."}`;
    if (line !== said) say(line);
    const icon = what.kind !== "train" ? "bus" : shown.title === LINES.central ? "underground" : "overground";
    const html = `<div class="inspector-title-section panel-header">
        <span class="inspector-title-emoji" aria-hidden="true">${root.appIconHtml ? root.appIconHtml(icon) : ""}</span>
        <div class="inspector-title-copy"><h2 class="transit-title" tabindex="-1">${escape(shown.title)}</h2><p class="type">${escape(shown.sub)}</p></div>
        <span class="inspector-header-action"><button class="button button-ghost button-small transit-close" type="button">${views.length > 1 || views[0].back ? "Back" : "Close"}</button></span>
      </div>
      <div class="inspector-body"><div class="departures-section transit-board">${leadNote(what)}${bodyHtml(what.kind, shown)}</div></div>`;
    // Only when it says something new: a button under a finger is left where it is.
    if (html === drawnHtml) return;
    drawnHtml = html;
    // The keyboard stays on the same row, wherever that is now, or goes to the heading once it has left the list.
    const held = panel.contains(root.document.activeElement) ? root.document.activeElement : null;
    const key = held?.dataset.key;
    const same = key ? `[data-key="${key}"]` : held?.classList.contains("transit-close") ? ".transit-close" : "";
    panel.innerHTML = html;
    if (held) (same && panel.querySelector(same) || panel.querySelector(".transit-title"))?.focus({ preventScroll: true });
  }

  function press(event) {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.classList.contains("transit-close")) { back(); return; }
    const what = current();
    const row = shown.rows[Number(button.dataset.row)];
    if (!row) return;
    // Noted before the map is asked for anything: a phone's sheet folds away for a stop.
    Object.assign(what, { at: scroller().scrollTop, key: button.dataset.key });
    if (what.kind === "stop") {
      open({ kind: "bus", line: row.line, id: row.id }, { from: true });
      host.pick(current());
    } else {
      host.go(what, row);
      open({ kind: "stop", stop: row.stop, name: row.name }, { from: true });
    }
  }

  const element = () => root.document.getElementById("inspector");

  function show() {
    const inspector = element();
    const scroller = inspector.querySelector(".inspector-scroll");
    if (!panel) {
      panel = root.document.createElement("div");
      panel.className = "transit-screen";
      panel.addEventListener("click", press);
      // The press is taken, so that it does nothing else to the screen under the panel.
      root.document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !event.defaultPrevented && isOpen()) { event.preventDefault(); close(); } });
    }
    if (panel.parentNode !== scroller) scroller.append(panel);
    inspector.classList.add("is-transit");
    drawnHtml = "";
    draw();
    scroller.scrollTop = 0;
  }
  // A new view is read from its heading.
  const lead = () => panel.querySelector(".transit-title")?.focus({ preventScroll: true });

  // What the panel was opened from: the keyboard goes back to it, or to the screen's heading where there was nothing to go back to.
  let opener = null;
  function giveBack() {
    const document = root.document;
    let to = opener?.isConnected ? opener : null;
    // A departures board is drawn again as it counts down: the same bus is found on it.
    if (!to && opener?.dataset.bus) to = document.querySelector(`[data-line="${opener.dataset.line}"][data-bus="${opener.dataset.bus}"]`);
    if (!to) {
      to = document.getElementById("inspectorTitle");
      to?.setAttribute("tabindex", "-1");
    }
    to?.focus({ preventScroll: true });
  }

  // Shows a bus, a stop or a train. `from`: it was reached from the panel, which leads back there. `trigger`: the button
  // that asked for it.
  function open(what, { from = false, trigger = null } = {}) {
    if (!host) return;
    if (same(current(), what)) return;
    const was = isOpen();
    if (!was) {
      const active = root.document.activeElement;
      opener = trigger || (active && active !== root.document.body ? active : null);
      under = { at: scroller().scrollTop, href: root.location.href };
    }
    views = from ? [...views, what] : [what];
    show();
    // A view with its own answer (a bus of a route the map does not ask about) has it asked for again; the pollers have the rest.
    const load = () => (current()?.own ? host.reload(current()) : null);
    if (!was) stopTicking = countdown({ draw: () => { if (host.gone()) close(); else draw(); }, load, alive: isOpen });
    host.changed();
    lead();
  }
  const scroller = () => element().querySelector(".inspector-scroll");
  // Where the screen under the panel was scrolled to, and at which address.
  let under = null;
  function back() {
    // A bus that the map went to from a departures board goes back to that board (js/places-map.js).
    if (views.length < 2) { const leave = views[0]?.back; close(); leave?.(); return; }
    views.pop();
    show();
    // A view that is returned to is where it was left, with the keyboard on the row that was followed.
    const { at, key } = current();
    // A sheet that has folded to its line has only the heading to show.
    const row = !element().classList.contains("minimized") && panel.querySelector(`[data-key="${key}"]`);
    if (row) { scroller().scrollTop = at; row.focus({ preventScroll: true }); } else lead();
    if (current().kind === "bus") host.pick(current());
  }
  function close() {
    if (!isOpen()) return;
    views = [];
    stopTicking();
    // Only a keyboard that was in the panel is moved: one that has gone elsewhere stays there.
    const held = panel.contains(root.document.activeElement);
    panel.remove();
    element().classList.remove("is-transit");
    say("");
    host.changed();
    // The same screen is where it was. Not another one, nor a sheet that has folded to its line.
    if (root.location.href === under.href && !element().classList.contains("minimized")) scroller().scrollTop = under.at;
    if (held) giveBack();
  }

  const api = {
    when, timeText, busView, stopView, trainView, boardRows, countdown,
    use: (given) => { host = given; },
    open, close, draw, isOpen, current,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Transit = api;
})(typeof window !== "undefined" ? window : globalThis);
