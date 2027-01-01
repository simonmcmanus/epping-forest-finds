// Epping Forest Finds — "Next Central line trains" on a town page (spec/spec-data-rendering.md, "Next trains on a town page").
// It asks TfL nothing itself: js/places-map.js feeds it what the Central line poller of js/tfl-live-trains.js is answered.
//
// A classic script loaded before js/places-map.js and js/app.js (see app.html).
(function (root) {
  // The towns with a Central line station of their own name, as the 3D map marks them.
  const STATIONS = {
    loughton: "Loughton", epping: "Epping", "buckhurst-hill": "Buckhurst Hill", "theydon-bois": "Theydon Bois",
    woodford: "Woodford", wanstead: "Wanstead", leytonstone: "Leytonstone", leyton: "Leyton",
  };
  const SHOWN = 3;
  // As in js/tfl-live-trains.js: a prediction older than this says nothing.
  const STALE_S = 120;
  const BLOCK = ".town-trains";
  const LEAVING = ".inspector-screen-ghost, [data-tab-slide-layer]";

  const stationFor = (slug) => STATIONS[slug] || null;
  // Ages are measured by TfL's clock, not the phone's (js/tfl-live-trains.js).
  const serverNow = (answer, now) => (root.TflLiveTrains || require("./tfl-live-trains.js")).serverNow(answer, now);
  const bare = (name) => String(name || "").replace(/ Underground Station$/, "");

  // { state: "loading" | "live" | "none" | "unavailable", trains: [{ towards, due }] }. `arrivals` is what TfL answered:
  // undefined while the first answer is awaited, null when there is none to be had.
  function board(arrivals, station, now) {
    const answer = (state, trains = []) => ({ state, trains });
    if (arrivals === undefined) return answer("loading");
    const at = serverNow(arrivals, now);
    const fresh = (Array.isArray(arrivals) ? arrivals : []).flatMap((item) => {
      // The same answer has the Overground's trains: the block is the Central line's.
      if (!item || (item.lineId && item.lineId !== "central")) return [];
      if (typeof item.stationName !== "string" || !Number.isFinite(item.timeToStation)) return [];
      const age = Math.max(0, (at - Date.parse(item.timestamp)) / 1000) || 0;
      return age > STALE_S ? [] : [{ item, seconds: Math.max(0, item.timeToStation - age) }];
    });
    if (!fresh.length) return answer("unavailable");
    const trains = fresh
      // A train that ends here is no use to someone waiting for it.
      .filter(({ item }) => bare(item.stationName) === station && bare(item.destinationName || item.towards) !== station)
      .sort((a, b) => a.seconds - b.seconds)
      .slice(0, SHOWN)
      .map(({ item, seconds }) => {
        const named = item.towards && !/check front/i.test(item.towards) ? item.towards : bare(item.destinationName);
        return { towards: named || "Check the front of the train", due: seconds < 60 ? "due" : `${Math.floor(seconds / 60)} min` };
      });
    return answer(trains.length ? "live" : "none", trains);
  }

  let arrivals;

  const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  function contentHtml(station) {
    const { state, trains } = board(arrivals, station, Date.now());
    const heading = `<h3 class="detail-section-heading departures-heading">Next Central line trains</h3>`;
    if (state === "loading") return `${heading}<p class="departures-loading">Loading train times…</p>`;
    if (state === "unavailable") return `${heading}<p class="departures-error">Live times are not available right now.</p>`;
    const list = state === "none"
      ? `<p class="departures-empty">No trains due in the next few minutes.</p>`
      : `<ul class="departures-list">${trains.map((train) => `<li class="departure-item"><span class="departure-direction">${escape(train.towards)}</span><span class="departure-time${train.due === "due" ? " due" : ""}">${train.due}</span></li>`).join("")}</ul>`;
    return `${heading}${list}<p class="departures-note">Live from Transport for London. Times can change.</p>`;
  }

  // "" for a town without a station. An automated browser gets the block only when a test sets __ffLiveTrainsOn, as with
  // the trains themselves, so that the town pages in screenshots stay as they are.
  function markup(slug) {
    const station = stationFor(slug);
    if (!station || (root.navigator?.webdriver && root.__ffLiveTrainsOn !== true)) return "";
    return `<section class="departures-section town-trains" data-town-trains="${slug}" aria-label="Next Central line trains">${contentHtml(station)}</section>`;
  }

  // The panel's markup without the block's changing times: the block is redrawn in place, not the About tab around it.
  const withoutBlock = (html) => html.replace(/<section class="departures-section town-trains"[\s\S]*?<\/section>/, "");

  let host = null;
  let shown = false;
  const blocks = () => (host ? [...host.querySelectorAll(BLOCK)].filter((block) => !block.closest(LEAVING)) : []);

  function paint() {
    for (const block of blocks()) {
      const html = contentHtml(stationFor(block.dataset.townTrains));
      // Compared as the browser reads it back, so that a redraw of the same times does not set off the observer again.
      const next = root.document.createElement("template");
      next.innerHTML = html;
      if (block.innerHTML !== next.innerHTML) block.innerHTML = html;
    }
  }

  // `body` is where the panel draws; `changed` is called as the block comes onto the screen and as it goes.
  function wire(body, changed) {
    // Node harnesses run the app with no observer to give.
    if (!body || !root.MutationObserver) return;
    host = body;
    const look = () => {
      paint();
      const now = blocks().length > 0;
      if (now === shown) return;
      shown = now;
      changed();
    };
    new root.MutationObserver(look).observe(body, { childList: true, subtree: true });
    look();
  }

  function feed(next) {
    arrivals = next;
    paint();
  }

  const api = { stationFor, board, markup, withoutBlock, wire, feed, wanted: () => shown };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TownTrains = api;
})(typeof window !== "undefined" ? window : globalThis);
