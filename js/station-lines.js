// Epping Forest Finds — the order of the lines' stations, and which come next from one (spec/spec-data-rendering.md,
// "Station card"). Orders are TfL's (/Line/<id>/Route/Sequence), cut to the part the app covers and enough beyond it to
// name three stations ahead. A classic script loaded before js/app.js; the function and the tests require the same file.
(function (root) {
  // Each path runs from the London end out to the forest end. `beyond` says the line goes on past the first station.
  const central = ["Liverpool Street", "Bethnal Green", "Mile End", "Stratford", "Leyton", "Leytonstone"];
  const east = [...central, "Snaresbrook", "South Woodford", "Woodford"];
  const LINES = {
    central: {
      paths: [
        [...east, "Buckhurst Hill", "Loughton", "Debden", "Theydon Bois", "Epping"],
        // The Hainault loop: from Leytonstone through Wanstead, and from Woodford through Roding Valley.
        [...central, "Wanstead", "Redbridge", "Gants Hill", "Newbury Park", "Barkingside", "Fairlop", "Hainault"],
        [...east, "Roding Valley", "Chigwell", "Grange Hill", "Hainault"],
      ],
      beyond: true,
    },
    weaver: {
      paths: [["Liverpool Street", "Bethnal Green", "Cambridge Heath", "London Fields", "Hackney Downs", "Clapton",
        "St James Street", "Walthamstow Central", "Wood Street", "Highams Park", "Chingford"]],
    },
    suffragette: {
      paths: [["Gospel Oak", "Upper Holloway", "Crouch Hill", "Harringay Green Lanes", "South Tottenham", "Blackhorse Road",
        "Walthamstow Queen's Road", "Leyton Midland Road", "Leytonstone High Road", "Wanstead Park", "Woodgrange Park",
        "Barking", "Barking Riverside"]],
    },
  };

  // One spelling for a station's name, ours or TfL's.
  const key = (name) => String(name || "")
    .replace(/\s*\((?:London|Central)\)/gi, "")
    .replace(/\s+via\s+.*$/i, "")
    .replace(/\s+(?:Underground|Rail|Bus)?\s*Station$/i, "")
    .replace(/^London (?=Liverpool)/i, "")
    .toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  const indexIn = (path, id) => path.findIndex((name) => key(name) === id);

  // The path and way (+1 out to the forest, -1 towards London) a train from `here` to `row`'s destination takes, or null.
  function wayOf(line, here, row) {
    const { paths, beyond } = LINES[line];
    const on = paths.filter((path) => indexIn(path, here) >= 0);
    const text = `${row.direction || ""} ${row.destination || ""}`;
    const via = /via newbury park/i.test(text) ? "newbury-park" : /via woodford/i.test(text) ? "roding-valley" : null;
    const dest = key(/check front/i.test(row.direction || "") || !row.direction ? row.destination : row.direction);
    for (const path of on) {
      const from = indexIn(path, here);
      if (via) {
        const to = indexIn(path, via);
        if (to > from) return { path, way: 1 };
        continue;
      }
      const to = indexIn(path, dest);
      if (to >= 0 && to !== from) return { path, way: Math.sign(to - from) };
    }
    if (dest && dest !== here && !/check-front/.test(dest) && beyond) return { path: on[0], way: -1 };
    if (/westbound/i.test(row.platform || "")) return { path: on[0], way: -1 };
    if (/eastbound/i.test(row.platform || "")) return { path: on[0], way: 1 };
    return null;
  }

  function ahead(line, path, here, way) {
    const from = indexIn(path, here);
    const rest = way > 0 ? path.slice(from + 1) : path.slice(0, from).reverse();
    if (!rest.length) return null;
    const ends = rest.length <= 3 && (way > 0 || !LINES[line].beyond);
    return { line, stations: rest.slice(0, 3), ends };
  }

  const linesAt = (here) => Object.keys(LINES).filter((line) => LINES[line].paths.some((path) => indexIn(path, here) >= 0));

  // What comes next from the station called `name`: along the way of the first of `departures` (soonest first) on a line
  // whose order is here, else the way out into the forest. { line, stations: up to three, ends: the line stops there }, or
  // null where there is nothing honest to say.
  function next(name, departures = []) {
    const here = key(name);
    const lines = linesAt(here);
    if (!lines.length) return null;
    for (const row of departures) {
      if (!lines.includes(row.lineId)) continue;
      const found = wayOf(row.lineId, here, row);
      const answer = found && ahead(row.lineId, found.path, here, found.way);
      if (answer) return answer;
    }
    if (lines.length > 1) return null;
    const [line] = lines;
    const path = LINES[line].paths.find((p) => indexIn(p, here) >= 0);
    return ahead(line, path, here, 1) || ahead(line, path, here, -1);
  }

  const api = { LINES, key, next };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.StationLines = api;
})(typeof window !== "undefined" ? window : globalThis);
