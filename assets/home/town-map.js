/*
 * Marketing homepage only: "What's on the map". The visitor lights one category and the map shows where its places are; the
 * statement beside it says how many. Six category buttons and the map are the controls: narrow to a sub-category with its row,
 * pick a town, zoom or pan, and every figure follows (exact figures for the whole forest from the page's own inventory, for a
 * town from the generated #townCounts block, and for part of the forest counted from the baked place grid,
 * assets/home/place-grid.json, via place-grid-count.js). The gold dots are that grid's cells.
 *
 * Without JavaScript the section stays as written: the whole inventory with its links, and the town links. Script reads that
 * markup, hides it and builds the box from it. If the outlines or grid cannot be loaded only the map is lost: the
 * categories and figures still work for the whole forest and the town links stand where the map was.
 *
 * Loaded as a plain script straight after the section's markup and data, so the box is in place before anything below it
 * exists: the swap cannot move the rest of the page. It may therefore only read what is above it in index.html.
 * Pure geometry, words and decisions are exported for test/home-town-map.test.js.
 */
(function () {
  "use strict";

  var MAX_POINTS = 260;
  var WIDTH = 1000;
  var MARGIN = 30;
  var TIMEOUT_MS = 10000;
  var FOREST_FRAC = 0.95; // this much of the forest's box in view counts as the whole forest
  var TOWN_SHARE = 0.3; // one town holds at least this much of the visible town area ...
  var TOWN_LEAD = 1.1; // ... and at least this many times the next town's share ...
  var TOWN_FILL = 0.55; // ... with this much of that town visible, makes it "the town in view"
  var TOWN_FILL_STAY = 0.45; // a town already shown stays shown a little longer as it leaves the frame, so it does not flicker
  var HIT_H = 44;
  // A few names sit off their town's centre so the label stays clear of its neighbours.
  var NUDGE = { "theydon-bois": [-20, 20], "high-beach": [-10, 20], chingford: [-18, 0], woodford: [0, 56], wanstead: [10, 10], leytonstone: [-6, 10], "buckhurst-hill": [4, -14] };
  // Labels whose badge sits on the right, so the name extends to the left of the town's anchor.
  var LEFT = { chingford: 1, leytonstone: 1, "high-beach": 1 };

  /* ---------- pure geometry ---------- */

  // Equirectangular, with longitude shrunk by the cosine of the mean latitude, fitted to all the bounds.
  // `forest` (optional) is the flat [lon, lat, ...] rings of data/forest-outline.json; the ones that touch the towns' box
  // are projected the same way and kept as `map.forest`.
  function layoutTowns(towns, forest) {
    var west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    towns.forEach(function (town) {
      west = Math.min(west, town.bounds[0]);
      south = Math.min(south, town.bounds[1]);
      east = Math.max(east, town.bounds[2]);
      north = Math.max(north, town.bounds[3]);
    });
    var shrink = Math.cos((south + north) / 2 * Math.PI / 180);
    var scale = (WIDTH - 2 * MARGIN) / ((east - west) * shrink);
    function project(lon, lat) {
      return [MARGIN + (lon - west) * shrink * scale, MARGIN + (north - lat) * scale];
    }
    var height = Math.ceil(2 * MARGIN + (north - south) * scale);
    var laid = towns.map(function (town) {
      var step = Math.ceil(town.border.length / MAX_POINTS);
      var points = town.border.filter(function (_, i) { return i % step === 0; })
        .map(function (point) { return project(point[0], point[1]); });
      var xs = points.map(function (p) { return p[0]; });
      var ys = points.map(function (p) { return p[1]; });
      var nudge = NUDGE[town.slug] || [0, 0];
      var at = project(town.centre.lon, town.centre.lat);
      return {
        slug: town.slug,
        name: town.name,
        points: points,
        area: polygonArea(points),
        bbox: [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)],
        at: [at[0] + nudge[0], at[1] + nudge[1]],
        left: !!LEFT[town.slug]
      };
    });
    var land = [];
    (forest || []).forEach(function (ring) {
      var pts = [], inside = false;
      for (var i = 0; i + 1 < ring.length; i += 2) {
        pts.push(project(ring[i], ring[i + 1]));
        if (ring[i] >= west && ring[i] <= east && ring[i + 1] >= south && ring[i + 1] <= north) inside = true;
      }
      if (inside && pts.length > 2) land.push(pts);
    });
    return {
      width: WIDTH,
      height: height,
      forest: land,
      box: [MARGIN, MARGIN, WIDTH - MARGIN, height - MARGIN],
      proj: { west: west, north: north, shrink: shrink, scale: scale },
      towns: laid
    };
  }

  function polygonArea(p) {
    var a = 0, i, j;
    for (i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]);
    return Math.abs(a / 2);
  }

  // Area of a polygon inside the rectangle [x0, y0, x1, y1] (Sutherland-Hodgman).
  function clippedArea(polygon, rect) {
    var out = polygon;
    var edges = [[0, rect[0], 1], [0, rect[2], -1], [1, rect[1], 1], [1, rect[3], -1]];
    for (var e = 0; e < 4 && out.length; e++) {
      var axis = edges[e][0], edge = edges[e][1], sign = edges[e][2];
      var input = out, prev = input[input.length - 1];
      out = [];
      for (var i = 0; i < input.length; i++) {
        var cur = input[i];
        var curIn = (cur[axis] - edge) * sign >= 0, prevIn = (prev[axis] - edge) * sign >= 0;
        if (curIn !== prevIn) {
          var t = (edge - prev[axis]) / (cur[axis] - prev[axis]);
          var cut = [0, 0];
          cut[axis] = edge;
          cut[1 - axis] = prev[1 - axis] + t * (cur[1 - axis] - prev[1 - axis]);
          out.push(cut);
        }
        if (curIn) out.push(cur);
        prev = cur;
      }
    }
    return out.length > 2 ? polygonArea(out) : 0;
  }

  function overlapArea(a, b) {
    var w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    var h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return w > 0 && h > 0 ? w * h : 0;
  }

  // The part of the frame the map is fitted to (the rest is left clear for the controls), in pixels.
  function regionOf(width, height, insets) {
    var ins = insets || {};
    var l = ins.l || 0, r = ins.r || 0, t = ins.t || 0, b = ins.b || 0;
    return { l: l, t: t, w: Math.max(60, width - l - r), h: Math.max(60, height - t - b) };
  }

  // A view is { k, tx, ty }: map units to pixels. The rectangle of the map it shows in the region, in map units.
  function visibleRect(view, region) {
    return [(region.l - view.tx) / view.k, (region.t - view.ty) / view.k,
      (region.l + region.w - view.tx) / view.k, (region.t + region.h - view.ty) / view.k];
  }

  function centreOf(view, region) {
    return [(region.l + region.w / 2 - view.tx) / view.k, (region.t + region.h / 2 - view.ty) / view.k];
  }

  function viewAround(centre, k, region) {
    return { k: k, tx: region.l + region.w / 2 - centre[0] * k, ty: region.t + region.h / 2 - centre[1] * k };
  }

  // Inverse of the projection: a map-unit rectangle as latitude and longitude bounds.
  function boundsOf(map, rect) {
    var p = map.proj;
    function lon(x) { return p.west + (x - MARGIN) / (p.shrink * p.scale); }
    function lat(y) { return p.north - (y - MARGIN) / p.scale; }
    return { south: lat(rect[3]), west: lon(rect[0]), north: lat(rect[1]), east: lon(rect[2]) };
  }

  // The view that centres a map-unit box in the region, filling `fill` of it. `extent(k)` may widen what must fit
  // (the labels hang beyond their towns): it returns [x0, y0, x1, y1] in pixels at scale k.
  function fitBox(box, region, fill, extent) {
    function ext(k) { return extent ? extent(k) : [k * box[0], k * box[1], k * box[2], k * box[3]]; }
    var k = Math.min(region.w / (box[2] - box[0]), region.h / (box[3] - box[1])) * fill;
    var e;
    for (var i = 0; i < 10 && extent; i++) {
      e = ext(k);
      k = Math.max(0.05, k * Math.min(region.w * fill / (e[2] - e[0]), region.h * fill / (e[3] - e[1])));
    }
    e = ext(k);
    return { k: k, tx: region.l + region.w / 2 - (e[0] + e[2]) / 2, ty: region.t + region.h / 2 - (e[1] + e[3]) / 2 };
  }

  // Keeps the forest from being lost: the scale stays in range and the view's centre inside the forest's box (with a
  // little slack). Fully zoomed out there is nowhere to go but home.
  function clampView(view, limits, box, region) {
    var k = Math.max(limits.kmin, Math.min(limits.kmax, view.k));
    if (k <= limits.kmin * 1.002) return { k: limits.home.k, tx: limits.home.tx, ty: limits.home.ty };
    var c = centreOf({ k: k, tx: view.tx, ty: view.ty }, region);
    var homeCentre = centreOf(limits.home, region);
    var out = [0, 0];
    for (var axis = 0; axis < 2; axis++) {
      var span = (axis ? region.h : region.w) / k;
      var slack = span * 0.15;
      var lo = box[axis] + span / 2 - slack, hi = box[axis + 2] - span / 2 + slack;
      out[axis] = lo > hi ? homeCentre[axis] : Math.max(lo, Math.min(hi, c[axis]));
    }
    return viewAround(out, k, region);
  }

  // What the visible rectangle is: the whole forest, one town, or just part of the forest.
  // options: { pinned: slug the visitor chose, previous: the last mode }.
  function decide(map, rect, options) {
    options = options || {};
    var boxArea = (map.box[2] - map.box[0]) * (map.box[3] - map.box[1]);
    var frac = overlapArea(rect, map.box) / boxArea;
    var sum = 0, top = null, second = 0;
    var rows = map.towns.map(function (town) {
      var b = town.bbox, a;
      if (b[2] < rect[0] || b[0] > rect[2] || b[3] < rect[1] || b[1] > rect[3]) a = 0;
      else if (b[0] >= rect[0] && b[2] <= rect[2] && b[1] >= rect[1] && b[3] <= rect[3]) a = town.area;
      else a = clippedArea(town.points, rect);
      sum += a;
      var row = { town: town, a: a, f: a / town.area };
      if (!top || a > top.a) { if (top) second = top.a; top = row; } else if (a > second) second = a;
      return row;
    });
    var share = sum > 0 && top ? top.a / sum : 0;
    var mode, slug = "";
    if (options.pinned) { mode = "town"; slug = options.pinned; }
    else if (frac >= FOREST_FRAC) mode = "forest";
    else if (top && share >= TOWN_SHARE && top.a >= TOWN_LEAD * second && top.f >= (options.previous === "town" ? TOWN_FILL_STAY : TOWN_FILL)) { mode = "town"; slug = top.town.slug; }
    else mode = "view";
    var inView = rows.filter(function (row) { return row.f >= 0.08 || (sum > 0 && row.a / sum >= 0.12); })
      .sort(function (a, b) { return b.a - a.a; })
      .map(function (row) { return { slug: row.town.slug, name: row.town.name }; });
    return { mode: mode, slug: slug, frac: frac, towns: inView };
  }

  // Honest rounding for counts that are estimated from area.
  function approx(n) { return n >= 1000 ? Math.round(n / 100) * 100 : n >= 100 ? Math.round(n / 10) * 10 : Math.round(n); }
  // The "about" total for part of the forest: rounded, but never less than any category quoted beside it (rounding down can
  // fall below one that is nearly everything in view) and never more than the forest holds.
  function aboutTotal(found, groups, forestTotal) {
    var most = Object.keys(groups).reduce(function (max, key) { return Math.max(max, groups[key]); }, 0);
    var total = approx(found), step = most >= 1000 ? 100 : 10;
    if (total < most) total = Math.ceil(most / step) * step;
    return Math.min(total, forestTotal);
  }

  // The forest-wide page of a category (a group such as "food" or a sub-category key such as "ponds_streams"). Every one has one.
  function categoryHref(key) { return "/nearby/" + String(key).replace(/_/g, "-") + "/"; }
  // The always-shown facilities have no category of their own: they are the map itself, so the forest's Nearby or the town's.
  function facilitiesHref(slug) { return slug ? "/places/" + slug + "/nearby/" : "/nearby"; }

  /* ---------- the words and links that follow what is lit ---------- */

  // What the big figure counts, as [one, many]. test/home-town-map.test.js holds this to the grid's keys.
  var WORDS = {
    nature: ["tree, pond or stream", "trees, ponds and streams"],
    trees: ["tree", "trees"], ponds_streams: ["pond or stream", "ponds and streams"],
    food: ["place to eat, drink and shop", "places to eat, drink and shop"],
    pubs: ["pub or bar", "pubs and bars"], restaurants: ["restaurant", "restaurants"], cafes: ["caf\u00e9", "caf\u00e9s"], shops: ["shop", "shops"],
    transport: ["way to get here", "ways to get here"],
    bus: ["bus stop", "bus stops"], underground: ["Underground station", "Underground stations"], national_rail: ["railway station", "railway stations"], parking: ["car park", "car parks"],
    history: ["piece of history", "pieces of history"],
    historic: ["historic site", "historic sites"], plaques: ["plaque", "plaques"], monuments: ["monument", "monuments"], ww2: ["WWII site", "WWII sites"],
    locations: ["local place", "local places"],
    churches: ["church", "churches"], education: ["place to study", "places to study"], medicine: ["medical site", "medical sites"], campsites: ["campsite", "campsites"],
    courts: ["court", "courts"], gyms: ["gym", "gyms"], leisure: ["leisure spot", "leisure spots"],
    stories: ["story", "stories"],
    legends: ["legend", "legends"], literature: ["literary place", "literary places"], film_tv: ["film and TV location", "film and TV locations"], art: ["artwork", "artworks"]
  };
  function wordsFor(key, count) { return (WORDS[key] || ["place", "places"])[count === 1 ? 0 : 1]; }

  // The one call to action. With no town it is the lit category's own page; in a town, that town's page for the category
  // where the app has one, else the town itself. `town` is { slug, name, pages } or null.
  function ctaFor(key, label, town) {
    if (!town) return { text: "See " + label + " in the app", href: categoryHref(key) };
    if (town.pages && town.pages[key]) return { text: "See " + label + " in " + town.name, href: town.pages[key] };
    return { text: "Open " + town.name + " in the app", href: "/places/" + town.slug + "/" };
  }

  /* ---------- the dots ---------- */

  function inPolygon(x, y, points) {
    var inside = false;
    for (var i = 0, j = points.length - 1; i < points.length; j = i++) {
      var a = points[i], b = points[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }

  // One dot per occupied grid cell for every category and sub-category, in map units and worked out once:
  // { key: { x, y, r, town } }, four parallel arrays. A dot sits at a fixed, scattered spot inside its cell (so the grid does
  // not show), its radius (in pixels at the whole-forest scale) grows gently with the count, and `town` is the index of the
  // town that holds it, or -1.
  function dotsFor(grid, map) {
    var cells = {}, out = {}, p = map.proj;
    grid.keys.forEach(function (key) {
      if (key === "always") return;
      var list = grid.cells[key] || [], index = 0;
      var mine = cells[key] = {}, group = cells[grid.groups[key]] = cells[grid.groups[key]] || {};
      for (var i = 0; i < list.length; i += 2) {
        index += list[i];
        mine[index] = list[i + 1];
        group[index] = (group[index] || 0) + list[i + 1];
      }
    });
    Object.keys(cells).forEach(function (key) {
      var indexes = Object.keys(cells[key]), n = indexes.length;
      var dots = out[key] = { x: new Float32Array(n), y: new Float32Array(n), r: new Float32Array(n), town: new Int8Array(n) };
      indexes.forEach(function (index, i) {
        var row = Math.floor(index / grid.cols), col = index % grid.cols;
        var hash = Math.sin(index * 12.9898) * 43758.5;
        var a = hash - Math.floor(hash), b = a * 7 - Math.floor(a * 7);
        var lon = grid.bounds.west + (col + 0.2 + a * 0.6) * grid.cellLon, lat = grid.bounds.south + (row + 0.2 + b * 0.6) * grid.cellLat;
        var x = MARGIN + (lon - p.west) * p.shrink * p.scale, y = MARGIN + (p.north - lat) * p.scale;
        dots.x[i] = x;
        dots.y[i] = y;
        dots.r[i] = Math.min(1.5 + 0.16 * Math.sqrt(cells[key][index]), 4);
        dots.town[i] = -1;
        map.towns.some(function (town, t) {
          var box = town.bbox;
          if (x < box[0] || x > box[2] || y < box[1] || y > box[3] || !inPolygon(x, y, town.points)) return false;
          dots.town[i] = t;
          return true;
        });
      });
    });
    return out;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      categoryHref: categoryHref, facilitiesHref: facilitiesHref, ctaFor: ctaFor, wordsFor: wordsFor, WORDS: WORDS, dotsFor: dotsFor, inPolygon: inPolygon,
      layoutTowns: layoutTowns, regionOf: regionOf, visibleRect: visibleRect, boundsOf: boundsOf, fitBox: fitBox,
      clampView: clampView, decide: decide, approx: approx, aboutTotal: aboutTotal, clippedArea: clippedArea, centreOf: centreOf, viewAround: viewAround
    };
  }
  if (typeof document === "undefined") return;

  /* ---------- the interactive part ---------- */

  var app = document.querySelector("[data-map-app]");
  var countsBlock = document.getElementById("townCounts");
  if (!app || !countsBlock || !window.fetch || !window.AbortController || !("IntersectionObserver" in window) || !window.PlaceGridCount) return;

  var inventory = app.querySelector("[data-map-inventory]");
  var list = app.querySelector("[data-town-list]");
  var facilities = app.querySelector("[data-inventory-always]");
  var facilitiesLink = app.querySelector("[data-inventory-always-link]");
  var townCounts = JSON.parse(countsBlock.textContent);
  var quiet = window.matchMedia("(prefers-reduced-motion: reduce)");
  var wide = window.matchMedia("(min-width: 960px)");
  var dark = window.matchMedia("(prefers-color-scheme: dark)");
  // Touch screens and phones: the page must scroll past the map, so gestures need a tap to switch them on.
  // (any-pointer covers a touchscreen laptop whose primary pointer is a mouse.)
  var gated = window.matchMedia("(max-width: 759px), (pointer: coarse), (any-pointer: coarse)");
  // Where the mouse is held back too (phones, coarse primary); on a touchscreen laptop only touch needs the tap.
  var touchFirst = window.matchMedia("(max-width: 759px), (pointer: coarse)");
  var NS = "http://www.w3.org/2000/svg";

  var towns = null, map = null, grid = null, dots = null, svgRoot = null, layer = null, canvas = null, pen = null, dotColour = "", ratio = 1;
  var items = {}, view = { k: 1, tx: 0, ty: 0 }, goal = null, limits = null, animation = 0, emitQueued = false;
  var pinned = "", homing = false, mode = "forest", shown = "", active = false, liveTimer = 0, hintTimer = 0;
  var instantNext = false, dragging = false, swallow = false;

  function fmt(n) { return Number(n).toLocaleString("en-GB"); }
  function number(node) { return Number(node.textContent.replace(/,/g, "")); }
  function text(node, value) { if (node.textContent !== value) node.textContent = value; }
  function make(tag, className, content) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }
  function icon(d, size) { return '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" aria-hidden="true" focusable="false"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'; }

  /* ----- the box, built from the page's own inventory ----- */

  // [{ key, label, icon, keys: [{ key, label, icon }] }] and the forest's figures, read once from the page as it was served.
  var forest = { total: number(inventory.querySelector(".inventory-total > strong")), always: number(facilities.querySelector("[data-inventory-always] > strong")), groups: {}, keys: {} };
  var groups = Array.prototype.map.call(inventory.querySelectorAll("[data-inventory-group]"), function (node) {
    var key = node.getAttribute("data-inventory-group"), link = node.querySelector("h3 a");
    forest.groups[key] = number(link.querySelector("strong"));
    return {
      key: key, label: link.querySelector("span").textContent.trim(), icon: link.querySelector("img").getAttribute("src"),
      keys: Array.prototype.map.call(node.querySelectorAll("[data-inventory-key]"), function (row) {
        var sub = row.getAttribute("data-inventory-key");
        forest.keys[sub] = number(row.querySelector("dd"));
        return { key: sub, label: row.querySelector("dt a").textContent.trim(), icon: row.querySelector("dt img").getAttribute("src") };
      })
    };
  });

  var box = make("div", "lit-box");
  var host = make("div", "town-map");
  var say = make("div", "lit-say");
  var figureNode = make("p", "lit-figure");
  var kind = make("p", "lit-kind");
  var of = make("p", "lit-of");
  var about = make("span");
  var totalNode = make("strong");
  var where = make("span");
  var cta = make("a", "cta-btn lit-cta");
  var cats = make("div", "lit-cats");
  var live = make("p", "map-app-sr");
  var back = null, zoomInButton = null, zoomOutButton = null;
  // What is lit: a category, and the sub-category it is narrowed to (or null).
  var lit = { group: groups[0], sub: null };
  var info = { mode: "forest", slug: "", name: "", counts: forest, towns: [] };

  function image(src) { var img = make("img"); img.src = src; img.alt = ""; return img; }
  function toggle(className, entry, count) {
    var b = make("button", className);
    b.type = "button";
    b.setAttribute("aria-pressed", "false");
    entry.button = b;
    entry.count = count;
    return b;
  }

  function buildBox() {
    host.setAttribute("data-town-map", "");
    say.setAttribute("data-map-summary", "");
    say.setAttribute("role", "region");
    figureNode.setAttribute("data-lit-figure", "");
    kind.setAttribute("data-lit-kind", "");
    totalNode.setAttribute("data-map-total", "");
    where.setAttribute("data-map-where", "");
    cta.setAttribute("data-cta", "app");
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    live.setAttribute("data-map-live", "");
    of.append("of ", about, totalNode, " places and features ", where);
    say.append(figureNode, kind, of);
    cats.setAttribute("role", "group");
    cats.setAttribute("aria-label", "Categories");
    groups.forEach(function (group) {
      var count = make("strong");
      var b = toggle("lit-cat", group, count);
      b.setAttribute("data-lit-group", group.key);
      b.append(image(group.icon), count, make("span", "", group.label));
      b.addEventListener("click", function () { light(group, null); });
      cats.appendChild(b);
      group.list = make("ul", "lit-keys");
      group.list.setAttribute("aria-label", group.label);
      group.keys.forEach(function (sub) {
        var number = make("strong");
        var row = toggle("lit-key", sub, number);
        row.setAttribute("data-lit-key", sub.key);
        row.append(image(sub.icon), make("span", "", sub.label), number);
        row.addEventListener("click", function () { light(group, lit.sub === sub ? null : sub); });
        sub.row = make("li");
        sub.row.appendChild(row);
        group.list.appendChild(sub.row);
      });
      say.appendChild(group.list);
    });
    say.appendChild(cta);
    arrange();
    wide.addEventListener("change", arrange);
  }

  // Wide: the statement and the map side by side, the categories beneath. Phones: categories, map, statement. The page's order
  // is the order seen, so Tab and a screen reader follow it.
  function arrange() {
    var focused = box.contains(document.activeElement) ? document.activeElement : null;
    box.append.apply(box, (wide.matches ? [say, host, cats] : [cats, host, say]).concat(facilities, live));
    if (focused) focused.focus({ preventScroll: true });
  }

  /* ----- the figures: each eases to its new value ----- */

  var figures = [];
  function figure(node, read) { figures.push({ node: node, read: read, shown: null, target: null, from: 0, start: null }); }
  function litEntry() { return lit.sub || lit.group; }
  function countOf(entry, counts) { return (entry.keys ? counts.groups : counts.keys)[entry.key] || 0; }

  var rafTween = 0;
  function tweenFrame(now) {
    var busy = false;
    figures.forEach(function (f) {
      if (f.shown === f.target) return;
      if (f.start === null) f.start = now;
      var p = Math.max(0, Math.min(1, (now - f.start) / 300));
      f.shown = p >= 1 ? f.target : f.from + (f.target - f.from) * (1 - Math.pow(1 - p, 3));
      f.node.textContent = fmt(Math.round(f.shown));
      if (p < 1) busy = true;
    });
    rafTween = busy ? requestAnimationFrame(tweenFrame) : 0;
  }
  function setFigure(f, value, instant) {
    if (value === f.target && (f.shown === f.target || !instant)) return;
    f.target = value;
    if (instant || quiet.matches || f.shown === null) { f.shown = value; f.node.textContent = fmt(value); return; }
    f.from = f.shown;
    f.start = null;
    if (!rafTween) rafTween = requestAnimationFrame(tweenFrame);
  }

  /* ----- what to say for the current view and what is lit ----- */

  function light(group, sub) {
    lit = { group: group, sub: sub };
    render(false);
    announce();
    drawDots();
  }

  // The view is still travelling, so a count can pass through nought on the way to somewhere it is not.
  function moving() { return !!animation || dragging; }

  function render(instant) {
    var counts = info.counts, town = info.mode === "town" ? { slug: info.slug, name: info.name, pages: townCounts[info.slug].pages } : null;
    // A narrowed sub-category there is none of here widens back to its category.
    if (lit.sub && !countOf(lit.sub, counts) && !moving()) lit = { group: lit.group, sub: null };
    var entry = litEntry();
    groups.forEach(function (group) {
      group.button.setAttribute("aria-pressed", String(group === lit.group));
      group.list.hidden = group !== lit.group;
      group.keys.forEach(function (sub) {
        var none = !countOf(sub, counts) && sub !== lit.sub;
        if (none && document.activeElement === sub.button) group.button.focus({ preventScroll: true });
        sub.row.hidden = none;
        sub.button.setAttribute("aria-pressed", String(sub === lit.sub));
      });
    });
    figures.forEach(function (f) { setFigure(f, f.read(counts), instant); });
    text(kind, wordsFor(entry.key, countOf(entry, counts)));
    text(about, info.mode === "view" ? "about " : "");
    text(where, town ? "in " + town.name : info.mode === "view" ? "in view" : "across the forest");
    say.setAttribute("aria-label", town ? town.name + ": places on the map" : info.mode === "view" ? "Places in view on the map" : "Places across the forest");
    var go = ctaFor(entry.key, entry.label, town);
    text(cta, go.text);
    cta.setAttribute("href", go.href);
    facilitiesLink.setAttribute("href", facilitiesHref(town ? town.slug : ""));
  }

  // Said once the visitor stops, so it never chatters while the map is dragged; nothing until they have changed something.
  var said = "";
  function summary() {
    var total = fmt(info.counts.total), entry = litEntry();
    var names = info.towns.map(function (t) { return t.name; });
    return (info.mode === "town" ? info.name + " selected. " + total + " places."
      : info.mode === "view" ? "In view, about " + total + " places."
      : "Showing the whole forest, " + total + " places.")
      + " " + entry.label + ": " + fmt(countOf(entry, info.counts)) + "."
      + (info.mode !== "view" ? "" : names.length ? " Towns in view: " + names.slice(0, 3).join(", ") + (names.length > 3 ? " and " + (names.length - 3) + " more" : "") + "." : " No towns in view.");
  }
  function announce() {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(function () {
      if (dragging) return; // still held: letting go says it
      var now = summary();
      if (now !== said) { said = now; live.textContent = now; }
    }, 450);
  }

  function summarise(decision, rect) {
    if (decision.mode === "town") return { mode: "town", slug: decision.slug, name: items[decision.slug].town.name, counts: townCounts[decision.slug], towns: decision.towns };
    if (decision.mode === "forest") return { mode: "forest", slug: "", name: "", counts: forest, towns: decision.towns };
    var found = window.PlaceGridCount.countInBounds(grid, boundsOf(map, rect));
    // The total is rounded and called "about"; everything else is the grid's own count, so rows still add up to their category.
    return { mode: "view", slug: "", name: "", towns: decision.towns, counts: { total: aboutTotal(found.total, found.byGroup, forest.total), groups: found.byGroup, keys: found.byKey, always: found.byKey.always || 0 } };
  }

  /* ----- the map ----- */

  function svg(name, attributes) {
    var node = document.createElementNS(NS, name);
    Object.keys(attributes || {}).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    return node;
  }

  function region() {
    // Where gestures need a tap, "Explore the map" sits at the foot.
    return regionOf(host.clientWidth, host.clientHeight, gated.matches ? { t: 14, l: 8, r: 8, b: 64 } : { t: 26, l: 16, r: 16, b: 26 });
  }

  // How far each label reaches either side of its town's anchor (the middle of its badge).
  function measureLabels() {
    map.towns.forEach(function (town) {
      var item = items[town.slug], width = item.label.offsetWidth, half = item.badge.offsetWidth / 2;
      item.extent = town.left ? { l: half - width, r: half } : { l: -half, r: width - half };
    });
  }

  function extentFor(some, area) {
    return function (k) {
      var x0 = k * area[0], y0 = k * area[1], x1 = k * area[2], y1 = k * area[3];
      some.forEach(function (town) {
        var e = items[town.slug].extent, ax = k * town.at[0], ay = k * town.at[1];
        x0 = Math.min(x0, ax + e.l); x1 = Math.max(x1, ax + e.r);
        y0 = Math.min(y0, ay - HIT_H / 2); y1 = Math.max(y1, ay + HIT_H / 2);
      });
      return [x0, y0, x1, y1];
    };
  }

  function townView(item) { return fitBox(item.town.bbox, region(), 0.92, extentFor([item.town], item.town.bbox)); }

  function computeLimits() {
    var home = fitBox(map.box, region(), 1, extentFor(map.towns, map.box));
    var best = 0;
    map.towns.forEach(function (town) { best = Math.max(best, townView(items[town.slug]).k); });
    limits = { home: home, region: region(), kmin: home.k, kmax: Math.max(best * 1.15, home.k * 3) };
  }

  function clamp(v) { return clampView(v, limits, map.box, region()); }
  function atHome() { return view.k <= limits.kmin * 1.002; }

  function apply(next) {
    view = next;
    layer.style.transform = "translate(" + next.tx.toFixed(2) + "px, " + next.ty.toFixed(2) + "px) scale(" + next.k.toFixed(4) + ")";
    var W = host.clientWidth, H = host.clientHeight;
    map.towns.forEach(function (town) {
      var item = items[town.slug];
      var x = next.tx + next.k * town.at[0], y = next.ty + next.k * town.at[1];
      item.label.style.transform = "translate(" + Math.round(x + item.extent.l) + "px, " + Math.round(y - HIT_H / 2) + "px)";
      // A town on its way in, or left on the way out, can swing past the edge mid-move: that is not leaving the screen.
      var off = !homing && town.slug !== pinned && (x + item.extent.r < 0 || x + item.extent.l > W || y < -20 || y > H + 20);
      if (off !== item.off) { item.off = off; refreshTab(item); item.label.style.visibility = off ? "hidden" : ""; }
    });
    zoomInButton.setAttribute("aria-disabled", String(next.k >= limits.kmax * 0.998));
    zoomOutButton.setAttribute("aria-disabled", String(atHome()));
    drawDots();
    queueEmit();
  }

  // Gold where the lit category's places are; in a town, the places beyond its outline are dimmed. Drawn only when the view,
  // what is lit, the size or the colour scheme changes.
  function drawDots() {
    if (!pen || !limits) return;
    var W = host.clientWidth, H = host.clientHeight, found = dots[litEntry().key];
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, W, H);
    if (!found) return;
    var size = Math.sqrt(view.k / limits.kmin) * Math.max(0.75, Math.min(1.2, H / 640));
    var chosen = mode === "town" ? items[shown].index : -1;
    pen.fillStyle = dotColour;
    for (var i = 0; i < found.x.length; i++) {
      var x = found.x[i] * view.k + view.tx, y = found.y[i] * view.k + view.ty;
      if (x < -9 || y < -9 || x > W + 9 || y > H + 9) continue;
      pen.globalAlpha = chosen >= 0 && found.town[i] !== chosen ? 0.22 : 0.88;
      pen.beginPath();
      pen.arc(x, y, found.r[i] * size, 0, 2 * Math.PI);
      pen.fill();
    }
  }
  function readDotColour() { dotColour = getComputedStyle(canvas).color; }
  function sizeCanvas() {
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(host.clientWidth * ratio), h = Math.round(host.clientHeight * ratio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }

  function queueEmit() {
    if (emitQueued || !map) return;
    emitQueued = true;
    requestAnimationFrame(emit);
  }

  // Labels off screen, or of towns other than the one shown, are taken out of the way. One that has keyboard focus hands it to
  // the map first, so the keys carry on working.
  function refreshTab(item) {
    var other = mode === "town" && item.town.slug !== shown;
    if ((item.off || other) && document.activeElement === item.label) host.focus({ preventScroll: true });
    item.label.tabIndex = item.off || other ? -1 : 0;
    if (other) item.label.setAttribute("aria-hidden", "true"); else item.label.removeAttribute("aria-hidden");
  }

  function emit() {
    emitQueued = false;
    if (!map) return;
    var rect = visibleRect(view, region());
    var decision = decide(map, rect, { pinned: pinned, previous: mode });
    if (homing) decision = { mode: "forest", slug: "", frac: decision.frac, towns: decision.towns };
    var was = shown;
    mode = decision.mode;
    shown = decision.slug;
    info = summarise(decision, rect);
    host.classList.toggle("is-town", mode === "town");
    map.towns.forEach(function (town) {
      var item = items[town.slug], on = town.slug === shown;
      item.area.classList.toggle("is-selected", on);
      item.edge.classList.toggle("is-selected", on);
      item.label.classList.toggle("is-selected", on);
      item.label.setAttribute("aria-pressed", String(on));
      refreshTab(item);
    });
    if (shown && shown !== was) layer.appendChild(items[shown].edge); // its outline over its neighbours'
    var litBefore = lit.sub, instant = instantNext;
    instantNext = false;
    render(instant);
    if (!instant) announce();
    if (shown !== was || lit.sub !== litBefore) drawDots();
    var home = homing || (mode === "forest" && atHome());
    if (home && document.activeElement === back) host.focus({ preventScroll: true });
    back.hidden = home;
  }

  /* ----- motion ----- */

  function stopAnimation() { homing = false; if (animation) { cancelAnimationFrame(animation); animation = 0; } }

  // One eased move to the target (instant under reduced motion), travelling in log scale so zooms feel even.
  // `toForest` marks the way out to the whole forest: the figures are the forest's from the first frame, because the view passes over
  // other towns on the way and must not flash each of them up as if it had been chosen.
  function animateTo(target, duration, toForest) {
    target = clamp(target);
    stopAnimation();
    if (!duration || quiet.matches) { apply(target); return; }
    homing = !!toForest;
    var R = region();
    var from = view, c0 = centreOf(from, R), c1 = centreOf(target, R), t0 = null;
    var l0 = Math.log(from.k), l1 = Math.log(target.k);
    function step(now) {
      if (t0 === null) t0 = now;
      var p = Math.min(1, (now - t0) / duration), e = 1 - Math.pow(1 - p, 3);
      if (p >= 1) { animation = 0; homing = false; apply(target); return; }
      apply(viewAround([c0[0] + (c1[0] - c0[0]) * e, c0[1] + (c1[1] - c0[1]) * e], Math.exp(l0 + (l1 - l0) * e), R));
      animation = requestAnimationFrame(step);
    }
    animation = requestAnimationFrame(step);
  }
  function current() { return animation && goal ? goal : view; }
  function go(next, duration) { goal = clamp(next); animateTo(goal, duration); }
  function zoomAt(px, py, factor, duration) {
    var v = current(), k = Math.max(limits.kmin, Math.min(limits.kmax, v.k * factor)), r = k / v.k;
    go({ k: k, tx: px - (px - v.tx) * r, ty: py - (py - v.ty) * r }, duration);
  }
  function zoomBy(factor) {
    var R = region();
    pinned = "";
    zoomAt(R.l + R.w / 2, R.t + R.h / 2, factor, 280);
  }
  function panBy(dx, dy) {
    var v = current();
    pinned = "";
    go({ k: v.k, tx: v.tx - dx, ty: v.ty - dy }, 180);
  }
  function goHome() { pinned = ""; goal = null; animateTo(limits.home, 520, true); }
  function select(slug) {
    if (!items[slug]) { goHome(); return; }
    pinned = slug;
    goal = null;
    animateTo(townView(items[slug]), 560);
  }
  function pick(slug) { if (shown === slug && mode === "town") goHome(); else select(slug); }

  /* ----- drawing ----- */

  function hover(item, on) {
    item.area.classList.toggle("is-hover", on);
    item.label.classList.toggle("is-hover", on);
  }
  function isMouse(e) { return e.pointerType === "mouse" || e.pointerType === "pen"; }
  function shape(points) { return "M" + points.map(function (p) { return p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("L") + "Z"; }

  // The woodland lies on the towns' land and under their outlines, and pans and zooms with them. Purely decorative.
  // It arrives on its own, after the towns have drawn, and is projected exactly as the towns are.
  function addForest(rings) {
    if (!map || !layer || !rings) return;
    var shapes = layoutTowns(towns, rings).forest;
    if (!shapes.length) return;
    layer.insertBefore(svg("path", { "class": "map-forest", "aria-hidden": "true", d: shapes.map(shape).join("") }), layer.querySelector(".town-map-edge"));
  }

  function draw() {
    map = layoutTowns(towns);
    dots = dotsFor(grid, map);
    svgRoot = svg("svg", { "class": "map-svg", focusable: "false", "aria-hidden": "true" });
    layer = svg("g", { "class": "map-layer" });
    svgRoot.appendChild(layer);
    canvas = make("canvas", "map-dots");
    canvas.setAttribute("aria-hidden", "true");
    // Land, (woodland,) outlines, dots, labels: bottom to top.
    map.towns.forEach(function (town, index) {
      var item = items[town.slug] = { town: town, index: index, off: false, extent: { l: -13, r: 80 } };
      item.area = svg("path", { "class": "town-map-area", d: shape(town.points), "data-town": town.slug });
      item.edge = svg("path", { "class": "town-map-edge", d: shape(town.points) });
      item.area.addEventListener("pointerenter", function (e) { if (isMouse(e) && !dragging) hover(item, true); });
      item.area.addEventListener("pointerleave", function (e) { if (isMouse(e)) hover(item, false); });
      item.area.addEventListener("click", function (e) { e.stopPropagation(); if (e.detail < 2) pick(town.slug); });
      layer.appendChild(item.area);
    });
    map.towns.forEach(function (town) { layer.appendChild(items[town.slug].edge); });
    var stage = document.createDocumentFragment();
    back = make("button", "map-back");
    back.type = "button";
    back.hidden = true;
    back.setAttribute("data-map-back", "");
    back.innerHTML = icon("M19 12H5M11 6l-6 6 6 6", 16) + "<span>Whole forest</span>";
    back.addEventListener("click", leave);
    stage.append(back, svgRoot, canvas);
    // North to south is the tab order.
    map.towns.slice().sort(function (a, b) { return a.at[1] - b.at[1]; }).forEach(function (town) {
      var item = items[town.slug], b = make("button", "town-label" + (town.left ? " is-left" : ""));
      b.type = "button";
      b.setAttribute("data-town", town.slug);
      b.setAttribute("aria-pressed", "false");
      b.setAttribute("aria-label", town.name + ", " + fmt(townCounts[town.slug].total) + " places");
      item.label = b;
      item.badge = image("assets/home/town-badges/" + town.slug + "-96.png");
      b.append(item.badge, make("span", "", town.name));
      b.addEventListener("pointerenter", function (e) { if (isMouse(e) && !dragging) hover(item, true); });
      b.addEventListener("pointerleave", function (e) { if (isMouse(e)) hover(item, false); });
      b.addEventListener("click", function (e) { e.stopPropagation(); if (e.detail < 2) pick(town.slug); });
      b.addEventListener("focus", function () { if (b.matches(":focus-visible")) hover(item, true); });
      b.addEventListener("blur", function () { hover(item, false); });
      stage.appendChild(b);
    });
    svgRoot.addEventListener("click", function (e) { if (mode === "town" && e.detail < 2) goHome(); });
    // Only now is there a map to show, so only now do the plain town links give way. One that has focus passes it to its town.
    var held = list.contains(document.activeElement) ? items[document.activeElement.pathname.split("/")[2]] : null;
    host.replaceChildren(stage);
    host.removeAttribute("aria-busy");
    host.classList.remove("is-standby");
    pen = canvas.getContext("2d");
    readDotColour();
    dark.addEventListener("change", function () { readDotColour(); drawDots(); });
    controls();
    gestures();
    relayout(true);
    if (held) held.label.focus();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { relayout(false); });
    if (window.ResizeObserver) new ResizeObserver(function () { relayout(false); }).observe(host);
  }

  function relayout(first) {
    if (!map || !zoomInButton || !host.clientWidth || !host.clientHeight) return;
    // Where the map is, or is on its way to: a new size keeps the same middle at the same share of the zoom.
    var before = limits, at = current(), wasHome = !before || homing || at.k <= before.kmin * 1.01;
    measureLabels();
    sizeCanvas();
    computeLimits();
    stopAnimation();
    instantNext = first || instantNext;
    if (pinned) apply(clamp(townView(items[pinned])));
    else if (wasHome) apply(limits.home);
    else apply(clamp(viewAround(centreOf(at, before.region), at.k / before.kmin * limits.kmin, limits.region)));
  }

  /* ----- controls: zoom, and on phones Explore / Done ----- */

  function zoomButton(name, d, factor) {
    var b = make("button", "map-ctl-btn");
    b.type = "button";
    b.setAttribute("aria-label", name);
    b.title = name;
    b.innerHTML = icon(d, 22);
    // At a limit the button says so but keeps its focus, which a disabled button would drop.
    b.addEventListener("click", function (e) { e.stopPropagation(); if (b.getAttribute("aria-disabled") !== "true") zoomBy(factor); });
    return b;
  }

  function controls() {
    var group = make("div", "map-ctl");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Map zoom");
    zoomInButton = zoomButton("Zoom in", "M12 5v14M5 12h14", 1.5);
    zoomOutButton = zoomButton("Zoom out", "M5 12h14", 1 / 1.5);
    group.append(zoomInButton, zoomOutButton);

    var explore = make("button", "map-explore", "Explore the map");
    explore.type = "button";
    explore.setAttribute("data-map-explore", "");
    var done = make("button", "map-explore map-done", "Done");
    done.type = "button";
    done.setAttribute("data-map-done", "");
    done.hidden = true;
    explore.addEventListener("click", function (e) { e.stopPropagation(); setActive(true); });
    done.addEventListener("click", function (e) { e.stopPropagation(); setActive(false); });
    host.append(explore, done, group);
    host.exploreButtons = { explore: explore, done: done };

    var hint = make("p", "map-hint", /Mac|iPhone|iPad/.test(navigator.platform || "") ? "Use \u2318 + scroll to zoom" : "Use Ctrl + scroll to zoom");
    hint.setAttribute("data-map-hint", "");
    hint.setAttribute("aria-hidden", "true");
    host.appendChild(hint);
    host.hint = hint;

    host.setAttribute("tabindex", "0");
    host.setAttribute("role", "group");
    host.setAttribute("aria-roledescription", "map");
    host.setAttribute("aria-label", "Map of the forest and its towns. Arrow keys pan, plus and minus zoom, zero shows the whole forest.");
    host.classList.add("is-enhanced");
    syncGate();
    gated.addEventListener("change", syncGate);
    touchFirst.addEventListener("change", syncGate);
  }

  // Phones and touch screens: gestures are off until the visitor chooses "Explore the map", so a swipe scrolls the page.
  function setActive(on) {
    active = on && gated.matches;
    host.classList.toggle("is-active", active);
    host.exploreButtons.explore.hidden = active || !gated.matches;
    host.exploreButtons.done.hidden = !active;
    if (!active) host.exploreButtons.explore.hidden = !gated.matches;
    if (active) host.exploreButtons.done.focus({ preventScroll: true });
    else if (document.activeElement === host.exploreButtons.done) host.exploreButtons.explore.focus({ preventScroll: true });
  }
  function syncGate() {
    host.classList.toggle("is-gated", gated.matches);
    host.classList.toggle("is-touch-first", touchFirst.matches);
    if (!gated.matches) active = false;
    setActive(active);
    relayout(false); // Explore takes the foot of the map, so the fit changes
  }

  /* ----- gestures: one pointer pans, two pinch, Ctrl/Cmd + wheel zooms, a double-click or double-tap zooms in one step ----- */

  function gestures() {
    var pointers = new Map(), g = null, onBareForest = false;
    function local(e) { var r = host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
    function startDrag() { stopAnimation(); goal = null; pinned = ""; host.classList.add("is-dragging"); }
    function beginPan(id) { var p = pointers.get(id); g = { kind: "pan", id: id, sx: p.x, sy: p.y, v0: view, moved: false }; }
    function beginPinch() {
      var a = Array.from(pointers.values());
      g = { kind: "pinch", d0: Math.max(10, Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y)), cx: (a[0].x + a[1].x) / 2, cy: (a[0].y + a[1].y) / 2, v0: view };
      dragging = true;
      startDrag();
    }
    host.addEventListener("pointerdown", function (e) {
      if (e.target.closest && e.target.closest(".map-ctl, .map-back, .map-explore")) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      // A phone's map ignores drags until it is switched on, so the page scrolls under a swipe.
      if (gated.matches && !active && (touchFirst.matches || e.pointerType !== "mouse")) return;
      var p = local(e);
      pointers.set(e.pointerId, { x: p[0], y: p[1] });
      if (pointers.size === 1) beginPan(e.pointerId);
      else if (pointers.size === 2) {
        try { host.setPointerCapture(e.pointerId); } catch (err) { /* none */ }
        beginPinch();
      }
    });
    host.addEventListener("pointermove", function (e) {
      var pt = pointers.get(e.pointerId);
      if (!pt || !g) return;
      var p = local(e);
      pt.x = p[0]; pt.y = p[1];
      if (g.kind === "pinch" && pointers.size >= 2) {
        var a = Array.from(pointers.values());
        var d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), cx = (a[0].x + a[1].x) / 2, cy = (a[0].y + a[1].y) / 2;
        var k = Math.max(limits.kmin, Math.min(limits.kmax, g.v0.k * d / g.d0));
        var wx = (g.cx - g.v0.tx) / g.v0.k, wy = (g.cy - g.v0.ty) / g.v0.k;
        apply(clamp({ k: k, tx: cx - wx * k, ty: cy - wy * k }));
        return;
      }
      if (g.kind !== "pan" || e.pointerId !== g.id) return;
      var dx = p[0] - g.sx, dy = p[1] - g.sy;
      if (!g.moved) {
        if (Math.hypot(dx, dy) < (e.pointerType === "touch" ? 8 : 5)) return;
        g.moved = true;
        dragging = true;
        startDrag();
        g.v0 = view; g.sx = p[0]; g.sy = p[1];
        dx = dy = 0;
        try { host.setPointerCapture(e.pointerId); } catch (err) { /* none */ }
      }
      apply(clamp({ k: g.v0.k, tx: g.v0.tx + dx, ty: g.v0.ty + dy }));
    });
    function release(e) {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (pointers.size === 0) {
        if (dragging) { swallow = true; setTimeout(function () { swallow = false; }, 60); }
        dragging = false; g = null;
        host.classList.remove("is-dragging");
        queueEmit(); // at rest: a narrowed sub-category that is no longer in view widens back now
      } else if (pointers.size === 1) {
        beginPan(Array.from(pointers.keys())[0]);
        g.moved = true;
        dragging = true;
      }
    }
    host.addEventListener("pointerup", release);
    host.addEventListener("pointercancel", release);
    host.addEventListener("lostpointercapture", function (e) { if (e.pointerType === "mouse") release(e); });
    // A drag that ends over a town is not a tap on it.
    host.addEventListener("click", function (e) { if (swallow && !(e.target.closest && e.target.closest(".map-ctl, .map-back, .map-explore"))) { e.stopPropagation(); e.preventDefault(); } }, true);
    // What the first click of a double-click landed on, before anything acts on it (so while `mode` is still what was shown).
    host.addEventListener("click", function (e) {
      if (e.detail < 2) onBareForest = mode !== "town" && !(e.target.closest && e.target.closest("button, path.town-map-area"));
    }, true);
    host.addEventListener("dragstart", function (e) { e.preventDefault(); });
    host.addEventListener("wheel", function (e) {
      // Plain scrolling belongs to the page; zooming needs Ctrl (or Cmd), and a hint says so.
      if (!(e.ctrlKey || e.metaKey)) { if (!touchFirst.matches) flashHint(); return; }
      var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      if (!dy) return;
      e.preventDefault();
      pinned = "";
      var p = local(e);
      zoomAt(p[0], p[1], Math.exp(-dy * 0.01), Math.abs(dy) >= 50 ? 160 : 0);
    }, { passive: false });
    // A double-click on empty map zooms in one step about the pointer; if its first click chose or left a town, that is all it does.
    // A phone's map ignores it until Explore is on, so a double-tap on the page never zooms the map by surprise.
    host.addEventListener("dblclick", function (e) {
      if (e.target.closest && e.target.closest(".map-ctl, .map-back, .map-explore, .town-label, path.town-map-area")) return;
      if (touchFirst.matches && !active) return;
      e.preventDefault();
      if (!onBareForest) return;
      var p = local(e);
      pinned = "";
      zoomAt(p[0], p[1], 1.5, 280);
    });
    host.addEventListener("keydown", function (e) {
      if (e.target !== host && !(e.target.closest && e.target.closest(".town-label"))) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var R = region(), step = 0.2, handled = true;
      switch (e.key) {
        case "ArrowLeft": panBy(-R.w * step, 0); break;
        case "ArrowRight": panBy(R.w * step, 0); break;
        case "ArrowUp": panBy(0, -R.h * step); break;
        case "ArrowDown": panBy(0, R.h * step); break;
        case "+": case "=": zoomBy(1.5); break;
        case "-": case "_": zoomBy(1 / 1.5); break;
        case "0": case "Home": goHome(); break;
        default: handled = false;
      }
      if (handled) e.preventDefault();
    });
    // Tapping elsewhere on the page switches a phone's gestures off again.
    document.addEventListener("pointerdown", function (e) { if (active && !host.contains(e.target)) setActive(false); });
  }

  function flashHint() {
    host.hint.classList.add("is-on");
    clearTimeout(hintTimer);
    hintTimer = setTimeout(function () { host.hint.classList.remove("is-on"); }, 1600);
  }

  // Escape: switch a phone's gestures off first, then go back to the whole forest.
  app.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || !map || !limits) return;
    if (active) { setActive(false); return; }
    if (mode !== "forest" || pinned || !atHome()) goHome();
  });
  // Back hides itself, so focus moves on to the town just left (or the map if there was none, or its label is not on screen).
  function leave(e) {
    e.stopPropagation();
    var left = items[shown] || items[pinned];
    goHome();
    if (left && !left.off) {
      left.label.removeAttribute("aria-hidden");
      left.label.tabIndex = 0;
      left.label.focus({ preventScroll: true });
    }
    if (!left || document.activeElement !== left.label) host.focus({ preventScroll: true });
  }

  /* ----- start-up ----- */

  // Where the map will be (or could not be): a line saying so, and the plain town links, so a visitor is never left with neither.
  function standby(note, busy) {
    var line = make("p", "map-standby-note", note);
    if (busy) { line.setAttribute("data-map-loading", ""); line.setAttribute("role", "status"); }
    var focused = list.contains(document.activeElement) ? document.activeElement : null;
    host.replaceChildren(line, list);
    host.classList.add("is-standby");
    if (focused) focused.focus({ preventScroll: true }); // moving the list dropped it
  }

  // Only the map is lost: the categories and the forest's figures still work.
  function mapUnavailable() {
    map = null; pen = null; pinned = ""; shown = ""; mode = "forest";
    stopAnimation();
    ["aria-busy", "role", "aria-label", "aria-roledescription", "tabindex"].forEach(function (name) { host.removeAttribute(name); });
    host.className = "town-map";
    standby("The map could not load.", false);
    info = { mode: "forest", slug: "", name: "", counts: forest, towns: [] };
    render(true);
  }

  buildBox();
  figure(figureNode, function (c) { return countOf(litEntry(), c); });
  figure(totalNode, function (c) { return c.total; });
  figure(facilities.querySelector("[data-inventory-always] > strong"), function (c) { return c.always; });
  groups.forEach(function (group) {
    figure(group.count, function (c) { return countOf(group, c); });
    group.keys.forEach(function (sub) { figure(sub.count, function (c) { return countOf(sub, c); }); });
  });
  render(true);
  said = summary();
  host.setAttribute("aria-busy", "true");
  standby("Loading the map\u2026", true);
  inventory.hidden = true;
  app.appendChild(box);
  var intro = document.querySelector("[data-map-intro]");
  if (intro) intro.textContent = intro.getAttribute("data-map-intro");

  // The map's data is fetched only as the section nears the screen; its space is already reserved, so nothing moves when it draws.
  var observer = new IntersectionObserver(function (entries) {
    if (!entries.some(function (entry) { return entry.isIntersecting; })) return;
    observer.disconnect();
    var controller = new AbortController();
    var timeout = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
    function json(url) {
      return fetch(url, { signal: controller.signal }).then(function (response) {
        if (!response.ok) throw new Error("Unavailable: " + url);
        return response.json();
      });
    }
    // The woodland is only a backdrop: it never holds the towns back, and if it cannot be had the towns stay without it.
    var land = json("/data/forest-outline.json").then(function (data) { return data.polygons; }, function () { return null; });
    Promise.all([json("/data/towns.json"), json("assets/home/place-grid.json")])
      .then(function (data) {
        towns = data[0].towns;
        grid = data[1];
        draw();
        return land.then(addForest).catch(function () {}); // a failed backdrop never costs the map
      })
      .catch(mapUnavailable)
      .then(function () { clearTimeout(timeout); });
  }, { rootMargin: "100px 0px" });
  observer.observe(host);
})();
