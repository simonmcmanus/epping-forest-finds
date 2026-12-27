// Epping Forest Finds — made-up trains and buses for the 3D Places map on preview deploys only (spec/spec-data-rendering.md,
// "3D Places map"), so it can be looked at when there is no service. With ?sample=live (or ?sample=trains, ?sample=buses) on a
// *--epping-forest.netlify.app host, the pollers of js/tfl-live-trains.js and js/tfl-live-buses.js are answered from here
// instead of by TfL. On any other host this does nothing at all.
//
// A classic script loaded before js/places-map.js (see app.html). The address is read as the page opens, before the app
// moves on from it.
(function (root) {
  const PREVIEW_HOST = "--epping-forest.netlify.app";
  const opened = { hostname: root.location?.hostname, search: root.location?.search };

  // Along the line, from the Epping end: the order of the list is westbound.
  const TRAINS = [
    { id: "sample-1", stations: ["Loughton", "Buckhurst Hill", "Woodford", "South Woodford", "Snaresbrook", "Leytonstone", "Leyton"], start: 0 },
    { id: "sample-2", stations: ["Epping", "Theydon Bois", "Debden", "Loughton"], start: 250 },
    { id: "sample-3", stations: ["Wanstead"], start: 0 },
    // The Overground's two lines. `ends` is where one goes, towards the first station of its list and towards the last.
    { id: "sample-4", line: "weaver", stations: ["Chingford", "Highams Park", "Wood Street", "Walthamstow Central", "St James Street (London)"], ends: ["Chingford", "London Liverpool Street"], start: 0 },
    { id: "sample-5", line: "suffragette", stations: ["Blackhorse Road", "Walthamstow Queens Road", "Leyton Midland Road", "Leytonstone High Road"], ends: ["Gospel Oak", "Woodgrange Park"], start: 0 },
  ];
  const TRAIN_LEG_S = 100;

  // A run of ten stops of each route one way (way 0), with how far along the route each is, in tenths of a map unit, as in
  // places-map/data/bus-routes.json.
  const BUSES = {
    "20": [["1500IM1055",0],["1500IM1055B",4],["150042004003",23],["150042005002",69],["150042005004",100],["150042005006",121],["150042005008",145],["150042005010",166],["1500625",186],["150042006003",204]],
    "101": [["490010218U",190],["490013645L",218],["490004881J",230],["490003888D",254],["490000068B",266],["490007200Y",281],["490012058N2",304],["490011801N",324],["490003921N",344],["490005694C",375]],
    "179": [["490011628W",454],["490010418W",481],["490005157W",508],["490012285S",536],["490010601S",557],["490008091W",583],["490000217E",604],["490007164H",653],["490007137L",680],["490005259N",712]],
    "215": [["490005781N",200],["490014170N",235],["490011742N",265],["490008132N",279],["490009091N",308],["490007737N",341],["490007676L",371],["490005180E",383],["490003270A",410],["490005181N",441]],
    "230": [["490012991E1",220],["490010090E",252],["490007529E",276],["490013726K",303],["490013732R",321],["490013408S",344],["490009917B",382],["490009915E",398],["490006818E",430],["490000024B",526]],
    "257": [["490015102C",118],["490009135EJ",143],["490012080E",170],["490006342E",183],["490014569A",201],["490002116Z",225],["490014566E",245],["490008538T",281],["490012178S",300],["490009143S",341]],
    "275": [["490003450M",383],["490006834W",429],["490007493W",451],["490000274C",480],["490012579S",511],["490012403S",528],["490010612E",565],["490004374S",596],["490009730S",639],["490005002S",658]],
    "397": [["1500IM1055",0],["1500420021Y0",23],["1500IM502B",66],["150042012005",99],["150042012004",129],["1500IM2417",158],["150042010008",173],["150042010006",202],["1500IM504",293],["150042015006",293]],
    "w12": [["490008091W",374],["490000217D",397],["490007164H",445],["490007162J",462],["490003798S",491],["490005358S",515],["490003827S",541],["490012215S",568],["490000207B",603],["490008092S",618]],
    "w14": [["150042015006",0],["1500SAINS1",20],["1500LOUGHTON",40],["150042010002",72],["150042011010",96],["150042011008",134],["150042011007",198],["150042011005",232],["150042018002",258],["150042018004",290]],
  };
  // Tenths of a map unit a bus covers in a second (places-map/src/buses.js, SPEED).
  const BUS_PACE = 0.45;

  // Which leg of an endlessly repeated round of `legs` (seconds each) the clock is in, and how long until it ends.
  function due(legs, seconds) {
    let into = seconds % legs.reduce((a, b) => a + b, 0);
    let i = 0;
    while (into >= legs[i]) into -= legs[i++];
    return { i, left: Math.ceil(legs[i] - into) };
  }

  // As TfL's /Line/central,weaver,suffragette/Arrivals answers, cut down to what is read. Each train goes to and fro along its stations, with a
  // prediction for each station of the next round.
  function trains(now) {
    return TRAINS.flatMap(({ id, line, ends, stations, start }) => {
      const last = stations.length - 1;
      const round = last ? [...stations.keys(), ...[...stations.keys()].slice(1, -1).reverse()] : [0, 0];
      const { i, left } = due(round.map(() => TRAIN_LEG_S), now / 1000 + start);
      const from = stations[round[(i + round.length - 1) % round.length]];
      const currentLocation = from === stations[round[i]] ? `At ${from}` : `Between ${from} and ${stations[round[i]]}`;
      return round.map((_, ahead) => {
        const at = (i + ahead) % round.length;
        const west = last ? at > 0 && at <= last : at === 0;
        const towards = west ? "West Ruislip" : "Epping";
        const call = {
          vehicleId: id,
          stationName: `${stations[round[at]]} Underground Station`,
          timeToStation: left + ahead * TRAIN_LEG_S,
          platformName: west ? "Westbound" : "Eastbound",
          towards,
          currentLocation,
          timestamp: new Date(now).toISOString(),
        };
        if (!line) return call;
        const on = { ...call, lineId: line, stationName: `${stations[round[at]]} Rail Station`, destinationName: `${ends[west ? 1 : 0]} Rail Station` };
        return { ...on, platformName: "", towards: "", currentLocation: "" };
      });
    });
  }

  // As TfL's bus arrivals answer: two buses on each route, half a run apart, going from stop to stop.
  function buses(now) {
    return Object.entries(BUSES).flatMap(([line, stops]) => {
      const legs = stops.slice(1).map(([, d], i) => Math.max(1, Math.round((d - stops[i][1]) / BUS_PACE)));
      const whole = legs.reduce((a, b) => a + b, 0);
      return [0, 1].map((n) => {
        const { i, left } = due(legs, now / 1000 + (n * whole) / 2);
        return {
          vehicleId: `sample-${n + 1}`,
          lineId: line,
          naptanId: stops[i + 1][0],
          timeToStation: left,
          direction: "inbound",
          timestamp: new Date(now).toISOString(),
        };
      });
    });
  }

  // What to add to the poller of `kind` ("trains" or "buses"): a `fetch` of its own where samples are asked for, or nothing.
  function options(kind, location = opened, now = () => Date.now()) {
    if (!String(location.hostname).endsWith(PREVIEW_HOST)) return {};
    const asked = (new URLSearchParams(location.search).get("sample") || "").split(",");
    if (!asked.includes("live") && !asked.includes(kind)) return {};
    const answer = { trains, buses }[kind];
    return { fetch: async () => ({ ok: true, json: async () => answer(now()) }) };
  }

  const api = { options, trains, buses };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TflSampleArrivals = api;
})(typeof window !== "undefined" ? window : globalThis);
