// Epping Forest Finds — the card on a station's page (spec/spec-data-rendering.md, "Station card"): the live board of
// trains and buses, and the way on to transport on the map. Markup only: js/app.js asks for the times and draws this
// again as they count down. A classic script loaded after js/transit.js.
(function (root) {
  const lib = (name, file) => root[name] || require(file);
  const transit = () => lib("Transit", "./transit.js");

  const SHOWN = 6;
  // As js/transit.js: a prediction older than this says nothing.
  const STALE_MS = 120000;
  const MESSAGES = {
    loading: "Loading live times…",
    none: "No trains or buses due in the next few minutes.",
    noBuses: "No buses due in the next few minutes.",
    noTrains: "No trains due in the next few minutes.",
    trainsLost: "Train times are not available right now.",
    busesLost: "Bus times are not available right now.",
    lost: "Live times are not available right now.",
    offline: "Live times need a connection.",
  };
  const LINE_NAMES = { central: "Central line", victoria: "Victoria line", weaver: "Weaver line", suffragette: "Suffragette line", elizabeth: "Elizabeth line" };

  const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const icon = (name) => (root.appIconHtml ? root.appIconHtml(name, "app-icon") : "");
  // The Underground's roundel, the Overground's orange one (both drawn by css/inspector.css), and National Rail's sign for the rest.
  const roundel = (lineId, mode) => (lineId === "central" || mode === "tube" ? '<span class="roundel"></span>'
    : lineId === "weaver" || lineId === "suffragette" || mode === "overground" ? '<span class="roundel roundel--overground"></span>'
      : icon("national-rail"));

  const boardName = (name) => (/ station$/i.test(name) ? name : `${name} station`);

  // The rows still to come, counted down to `now`.
  function rows(data, now) {
    if (!data?.departures) return [];
    return transit().boardRows(data.departures, data.fetchedAt ?? now, now, root.TflLiveTrains?.serverNow(data, now));
  }

  // The board. `data` is the last answer, or null before there is one; `failed` says the latest try did not answer.
  function boardHtml(name, data, { now = Date.now(), failed = false, offline = false, loading = false } = {}) {
    const coming = rows(data, now).slice(0, SHOWN);
    const fresh = Boolean(data?.departures) && !failed && !offline && now - data.fetchedAt < STALE_MS;
    const said = loading ? MESSAGES.loading
      : coming.length ? ""
        : offline ? MESSAGES.offline
          : !fresh ? MESSAGES.lost : data.startsHere || data.trainsFailed ? MESSAGES.noBuses : data.busesFailed ? MESSAGES.noTrains : MESSAGES.none;
    // The half of the board that TfL did not answer for is said, with rows or without.
    const missing = loading || offline || said === MESSAGES.lost || !data ? ""
      : [data.trainsFailed && MESSAGES.trainsLost, data.busesFailed && MESSAGES.busesLost].filter(Boolean).map((line) => `<p class="departures-empty">${line}</p>`).join("");
    const row = (d) => {
      const isBus = d.mode === "bus";
      const badge = isBus
        ? `<span class="departure-line departure-line--bus"><span class="sr-only">Bus </span>${escape(d.line)}</span>`
        : `<span class="departure-mode">${roundel(d.lineId, d.mode)}<span class="sr-only">${escape(LINE_NAMES[d.lineId] || d.line)}</span></span>`;
      const cells = `${badge}<span class="departure-direction">${escape(d.direction)}</span><span class="departure-time${d.due ? " due" : ""}">${escape(d.time)}</span>`;
      return isBus && d.vehicleId
        ? `<li class="departure-item has-go"><button class="departure-go" type="button" data-line="${escape(d.lineId)}" data-bus="${escape(d.vehicleId)}">${cells}<span class="town-row-chevron" aria-hidden="true">›</span></button></li>`
        : `<li class="departure-item">${cells}</li>`;
    };
    const kind = said === MESSAGES.lost || said === MESSAGES.offline ? "departures-error" : loading ? "departures-loading" : "departures-empty";
    return `<div class="station-board-head"><h4 class="station-board-name">${escape(boardName(name))}</h4>${fresh ? '<span class="station-board-live"><span class="station-board-dot" aria-hidden="true"></span>Live</span>' : ""}</div>`
      + (said ? `<p class="${kind}">${said}</p>` : `<ul class="departures-list">${coming.map(row).join("")}</ul>`)
      + (data?.startsHere && !loading && !offline ? '<p class="departures-empty">TfL gives no times for trains that start here.</p>' : "")
      + missing;
  }

  // The card. `stampHtml` is the screen's one visit stamp slot (js/inspector.js).
  function cardHtml(name, { stampHtml = "", mapHref = "/nearby/transport/", offline = false } = {}) {
    return `<section class="station-card" aria-label="Trains and buses at ${escape(boardName(name))}">`
      + `<div class="station-card-body">`
      + `<div class="station-card-title"><h3 class="detail-section-heading">Real buses and trains</h3>${stampHtml}</div>`
      + `<p class="station-card-lead">These trains and buses are real, live from TfL.</p>`
      + `<div class="station-board" data-station-board>${boardHtml(name, null, { loading: !offline, offline })}</div>`
      + `<p class="station-card-note">Powered by TfL Open Data</p>`
      + `<a class="button station-card-map" href="${escape(mapHref)}">See transport on the map<span class="town-row-chevron" aria-hidden="true">›</span></a>`
      + `</div></section>`;
  }

  const api = { boardHtml, cardHtml, rows };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.StationCard = api;
})(typeof window !== "undefined" ? window : globalThis);
