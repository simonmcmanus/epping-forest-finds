// Epping Forest Finds — real Central line and Overground (Weaver, Suffragette) trains for the 3D Places map (spec/spec-data-rendering.md, "3D Places map").
// Asked of TfL straight from the browser while that map is on screen (js/places-map.js). TfL predicts arrivals rather than
// giving positions, so the engine works out where each train is from the next station it is due at.
//
// A classic script loaded before js/places-map.js (see app.html). It does nothing until a poller is started.
(function (root) {
  const URL_TRAINS = "https://api.tfl.gov.uk/Line/central,weaver,suffragette/Arrivals";
  const EVERY_MS = 45000;
  const GIVE_UP_MS = 20000;
  // A prediction older than this says nothing about where a train is now.
  const STALE_S = 120;

  // A phone's clock may be minutes out, so the age of a prediction is measured by the server's: how far that is from the
  // phone's is kept for each answer as it arrives.
  const clocks = new WeakMap();
  // The answer's Date header says it, with its Age where a cache held it. Without one (TfL does not let a browser read it)
  // the newest prediction in the answer stands for the time it was given.
  function keepClock(answer, headers, receivedAt) {
    const header = (name) => (headers && headers.get(name)) || "";
    let said = Date.parse(header("date")) + (Number(header("age")) || 0) * 1000;
    if (!Number.isFinite(said) && Array.isArray(answer)) {
      said = answer.reduce((newest, item) => Math.max(newest, Date.parse(item && item.timestamp) || -Infinity), -Infinity);
    }
    if (Number.isFinite(said)) clocks.set(answer, said - receivedAt);
  }
  // What the server's clock says when the phone's says `now`, going by this answer.
  const serverNow = (answer, now = Date.now()) => now + (clocks.get(answer) || 0);

  // The Overground's lines, which TfL answers for in the same request.
  const OVERGROUND = ["weaver", "suffragette"];
  // An Overground train whose next stop but one is this long after the next is not running yet.
  const APART_S = 900;
  const named = (name) => String(name || "").replace(/ \(London\)/, "").replace(/ (Underground|Rail) Station$/, "");

  // [{ id, station, seconds, east, location }]: for each train the next station it is due at, and in how many seconds.
  // `east` is undefined where the platform does not say; `location` is TfL's words for where the train is now.
  // An Overground train has also `line`, `then` (the station after that one) and `to` (where it goes).
  function estimate(arrivals, now) {
    if (!Array.isArray(arrivals)) return [];
    const at = serverNow(arrivals, now);
    const next = new Map();
    const stops = new Map();
    for (const item of arrivals) {
      const { vehicleId, stationName, timeToStation, platformName, timestamp, currentLocation, lineId } = item || {};
      if (!vehicleId || typeof stationName !== "string" || !Number.isFinite(timeToStation)) continue;
      const age = Math.max(0, (at - Date.parse(timestamp)) / 1000) || 0;
      if (age > STALE_S) continue;
      const seconds = Math.max(0, timeToStation - age);
      const station = named(stationName);
      const over = OVERGROUND.includes(lineId);
      if (over) stops.set(vehicleId, [...(stops.get(vehicleId) || []), { station, seconds }]);
      const had = next.get(vehicleId);
      if (had && had.seconds <= seconds) continue;
      const way = /(east|west)bound/i.exec(platformName || "");
      next.set(vehicleId, {
        id: vehicleId,
        station,
        seconds,
        east: way ? way[1].toLowerCase() === "east" : undefined,
        location: typeof currentLocation === "string" ? currentLocation : "",
        ...(over && { line: lineId, to: named(item.destinationName) }),
      });
    }
    return [...next.values()].flatMap((train) => {
      if (!train.line) return [train];
      const after = stops.get(train.id).filter((s) => s.station !== train.station).sort((a, b) => a.seconds - b.seconds)[0];
      if (after && after.seconds - train.seconds > APART_S) return [];
      return [{ ...train, then: after?.station }];
    });
  }

  // The arrivals, or null however it fails. Nothing about the reader goes with the request: no cookies and no page address.
  async function fetchArrivals(url, { fetch, signal, now = () => Date.now() }) {
    try {
      const response = await fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
      if (!response.ok) return null;
      const arrivals = await response.json();
      if (!Array.isArray(arrivals)) return null;
      keepClock(arrivals, response.headers, now());
      return arrivals;
    } catch {
      return null;
    }
  }

  const fetchTrainArrivals = (options) => fetchArrivals(URL_TRAINS, options);

  // `start` while the map is on screen, `stop` when it is not. `onTrains` is given the trains, or [] when there is nothing
  // live to go by. js/tfl-live-buses.js asks its own question with it (`url`, `read`, `every`, `good`). Nothing is asked while
  // the page is hidden or offline. Nor for a reader who saves data, or on a connection that is not `good`, unless `asked()`:
  // a panel opened by hand wants the answer. `onTrains` is given nothing then, so that the map stays as it is.
  function poller({
    onTrains,
    url = URL_TRAINS,
    read = estimate,
    every = EVERY_MS,
    flag = "__ffLiveTrainsOn",
    good = () => true,
    // A failed request changes nothing on the map while the last answer is still fresh.
    holds = false,
    asked = () => false,
    // What TfL answered, as it came, for js/town-trains.js: undefined as a first answer is awaited, null when there is none.
    onArrivals = () => {},
    fetch = (...args) => root.fetch(...args),
    now = () => Date.now(),
    setTimeout = (run, ms) => root.setTimeout(run, ms),
    clearTimeout = (id) => root.clearTimeout(id),
    document = root.document,
    window = root,
    navigator = root.navigator,
  }) {
    let wanted = false;
    let timer = 0;
    // The request in the air, or the wait for the next one: null when neither.
    let round = null;
    let live = false;
    // The last answer and when it was asked for: stopping and starting again does not ask any sooner than `every` after that.
    let last = null;
    // The last request that was answered.
    let answered = null;
    const held = (arrivals) => holds && !arrivals && answered && now() - answered.at < STALE_S * 1000;

    // Whether it may be asked for without anybody wanting it: what moves on the map goes by this.
    const freely = () => !(navigator.connection && navigator.connection.saveData) && good(navigator.connection);
    const tell = (given) => {
      const list = freely() ? given : [];
      if (!list.length && !live) return;
      live = list.length > 0;
      onTrains(list);
    };
    // An automated browser asks only when a test sets __ffLiveTrainsOn, so that screenshots do not move with the timetable.
    const may = () => wanted && document.visibilityState === "visible" && navigator.onLine !== false
      && (freely() || asked()) && (!navigator.webdriver || window[flag] === true);

    function quiet() {
      if (round) round.abort();
      round = null;
      clearTimeout(timer);
      timer = 0;
    }
    async function ask() {
      const mine = new AbortController();
      round = mine;
      const at = now();
      const late = setTimeout(() => mine.abort(), GIVE_UP_MS);
      const arrivals = await fetchArrivals(url, { fetch, signal: mine.signal, now });
      clearTimeout(late);
      if (round !== mine) return;
      last = { at, arrivals };
      if (arrivals) answered = last;
      if (!held(arrivals)) tell(read(arrivals, now()));
      onArrivals(arrivals);
      timer = setTimeout(ask, every);
    }
    function check() {
      if (!may()) {
        quiet();
        tell([]);
        onArrivals(null);
      } else if (!round) {
        const left = last ? last.at + every - now() : 0;
        if (left > 0) {
          round = new AbortController();
          tell(read(held(last.arrivals) ? answered.arrivals : last.arrivals, now()));
          onArrivals(last.arrivals);
          timer = setTimeout(ask, left);
        } else {
          onArrivals(undefined);
          ask();
        }
      }
    }
    const listen = (how) => {
      document[how]("visibilitychange", check);
      window[how]("online", check);
      window[how]("offline", check);
    };

    return {
      start() {
        // Started again: whether it may ask can have changed, as when a panel is opened or closed.
        if (wanted) {
          if (Boolean(round) !== Boolean(may())) check();
          return;
        }
        wanted = true;
        listen("addEventListener");
        check();
      },
      stop() {
        if (!wanted) return;
        wanted = false;
        listen("removeEventListener");
        check();
      },
    };
  }

  const api = { estimate, fetchArrivals, fetchTrainArrivals, poller, keepClock, serverNow };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TflLiveTrains = api;
})(typeof window !== "undefined" ? window : globalThis);
