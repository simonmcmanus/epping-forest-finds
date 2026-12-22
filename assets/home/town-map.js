/*
 * Marketing homepage only: "What's on the map". The map is the control: one fixed-size panel beside it (like the
 * app's panel) always shows counts and highlights for what is in view. Zoomed out that is the whole forest; as the
 * visitor zooms and pans the figures follow the visible area (counted from the baked place grid,
 * assets/home/place-grid.json, via place-grid-count.js); a town that fills the view, or one that was tapped, gives
 * that town's own summary and badge (exact figures from the generated #townCounts block). There is no list of towns:
 * the town pills on the map are the buttons.
 *
 * Without JavaScript the section stays as written: the whole-forest summary with its categories and a plain list of
 * town links. If the outlines or grid cannot be loaded, only the map is lost and the list of town links comes back.
 * Pure geometry and decisions are exported for test/home-town-map.test.js.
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
  var TOWN_FILL_STAY = 0.45; // a town already shown stays shown a little longer while zooming out
  var PILL_H = 28;
  var HIT_H = 44;
  // A few names sit off their town's centre so the pill stays inside its outline.
  var NUDGE = { "theydon-bois": [-20, 20], "high-beach": [-10, 20], chingford: [-18, 0], woodford: [0, 56], wanstead: [10, 10], leytonstone: [-6, 10], "buckhurst-hill": [4, -14] };
  // Pills whose badge sits on the right, so the name extends to the left of the town's anchor.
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

  // The part of the frame the map is drawn in (the rest is covered by the floating panel or controls), in pixels.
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
  // (the pills hang beyond their towns): it returns [x0, y0, x1, y1] in pixels at scale k.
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

  // Where a category (a group such as "food" or a sub-category key such as "ponds_streams") links. In a town it is that town's
  // own category page where the app has one (`pages`, the #townCounts list); everywhere else the forest-wide /nearby/<slug>/ page,
  // which every category has, so a category is never without a link.
  function categoryHref(key, pages) {
    if (pages && pages[key]) return pages[key];
    return "/nearby/" + String(key).replace(/_/g, "-") + "/";
  }
  // The always-shown facilities have no category of their own: they are the map itself, so the forest's Nearby or the town's.
  function facilitiesHref(slug) { return slug ? "/places/" + slug + "/nearby/" : "/nearby"; }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      categoryHref: categoryHref, facilitiesHref: facilitiesHref,
      layoutTowns: layoutTowns, regionOf: regionOf, visibleRect: visibleRect, boundsOf: boundsOf, fitBox: fitBox,
      clampView: clampView, decide: decide, approx: approx, clippedArea: clippedArea, centreOf: centreOf, viewAround: viewAround
    };
  }
  if (typeof document === "undefined") return;

  /* ---------- the interactive part ---------- */

  var app = document.querySelector("[data-map-app]");
  var countsBlock = document.getElementById("townCounts");
  if (!app || !countsBlock || !window.fetch || !window.AbortController || !("IntersectionObserver" in window) || !window.PlaceGridCount) return;

  var find = function (selector) { return app.querySelector(selector); };
  var host = find("[data-town-map]");
  var panel = find("[data-map-panel]");
  var list = find("[data-town-list]");
  var label = find("[data-total-label]");
  var chipList = find("[data-map-chips]");
  var more = find("[data-map-more]");
  var back = find("[data-map-back]");
  var live = find("[data-map-live]");
  var appLink = find('[data-cta="app"]');
  var inventory = find(".map-inventory");
  var totalNode = find(".inventory-total > strong");
  var totalUnit = find(".inventory-total > span");
  // The icon beside the total is the forest's own mark; in a town it becomes that town's badge.
  var sign = find(".inventory-total > img");
  var townCounts = JSON.parse(countsBlock.textContent);
  var intoApp = { text: appLink.textContent, href: appLink.getAttribute("href") };
  var forest = { sign: sign.getAttribute("src"), label: label.textContent, unit: totalUnit.textContent };
  var quiet = window.matchMedia("(prefers-reduced-motion: reduce)");
  var phone = window.matchMedia("(max-width: 759px)");
  // Touch screens and phones: the page must scroll past the map, so gestures need a tap to switch them on.
  // (any-pointer covers a touchscreen laptop whose primary pointer is a mouse.)
  var gated = window.matchMedia("(max-width: 759px), (pointer: coarse), (any-pointer: coarse)");
  // Where the mouse is held back too (phones, coarse primary); on a touchscreen laptop only touch needs the tap.
  var touchFirst = window.matchMedia("(max-width: 759px), (pointer: coarse)");
  var NS = "http://www.w3.org/2000/svg";

  var map = null, grid = null, svgRoot = null, layer = null, tipBox = null, tipText = null;
  var items = {}, view = { k: 1, tx: 0, ty: 0 }, goal = null, limits = null, animation = 0, emitQueued = false;
  var pinned = "", mode = "forest", shown = "", active = false, liveTimer = 0, hintTimer = 0;
  var instantNext = false;

  function fmt(n) { return Number(n).toLocaleString("en-GB"); }
  function text(node, value) { if (node.textContent !== value) node.textContent = value; }

  /* ----- the panel's figures: the forest's own text, a town's exact figures, or the grid's count for the view ----- */

  var figures = [];
  function figure(node, forestText, read) {
    if (node) figures.push({ node: node, forest: forestText, read: read, shown: 0, target: 0, from: 0, start: null });
  }
  figure(totalNode, totalNode.textContent, function (c) { return c.total; });
  figure(find("[data-inventory-always] > strong"), find("[data-inventory-always] > strong").textContent, function (c) { return c.always; });
  Array.prototype.forEach.call(inventory.querySelectorAll("[data-inventory-group]"), function (group) {
    var key = group.getAttribute("data-inventory-group");
    var node = group.querySelector("h3 strong");
    figure(node, node.textContent, function (c) { return c.groups[key]; });
  });
  Array.prototype.forEach.call(inventory.querySelectorAll("[data-inventory-key]"), function (row) {
    var key = row.getAttribute("data-inventory-key");
    var node = row.querySelector("dd");
    figure(node, node.textContent, function (c) { return c.keys[key]; });
  });
  figures.forEach(function (f) { f.shown = f.target = Number(f.forest.replace(/,/g, "")); });

  var rafTween = 0;
  function tweenFrame(now) {
    var busy = false;
    figures.concat(Object.keys(chipFigures).map(function (k) { return chipFigures[k]; })).forEach(function (f) {
      if (f.shown === f.target) return;
      if (f.start === null) f.start = now;
      var p = Math.min(1, (now - f.start) / 300);
      f.shown = p >= 1 ? f.target : f.from + (f.target - f.from) * (1 - Math.pow(1 - p, 3));
      f.node.textContent = fmt(Math.round(f.shown));
      if (p < 1) busy = true;
    });
    rafTween = busy ? requestAnimationFrame(tweenFrame) : 0;
  }
  function setFigure(f, value, instant) {
    if (value === f.target && f.shown === f.target) return;
    f.target = value;
    if (instant || quiet.matches) { f.shown = value; f.node.textContent = fmt(value); return; }
    f.from = f.shown;
    f.start = null;
    if (!rafTween) rafTween = requestAnimationFrame(tweenFrame);
  }

  // Each group and category: its forest-wide link and visibility, and what a town's page map calls it.
  var categories = Array.prototype.map.call(inventory.querySelectorAll("[data-inventory-group], [data-inventory-key]"), function (node) {
    var isGroup = node.hasAttribute("data-inventory-group");
    var link = node.querySelector(isGroup ? "h3 a" : "dt a");
    return {
      node: node, link: link, hidden: node.hidden, isGroup: isGroup,
      key: node.getAttribute(isGroup ? "data-inventory-group" : "data-inventory-key")
    };
  });

  // Every category always links: in a town to that town's own page where there is one, else the forest-wide page; empty ones are left out.
  var facilitiesLink = find("[data-inventory-always-link]");
  function showCategories(slug, counts) {
    var town = townCounts[slug];
    facilitiesLink.setAttribute("href", facilitiesHref(town ? slug : ""));
    categories.forEach(function (entry) {
      entry.link.setAttribute("href", categoryHref(entry.key, town && town.pages));
      entry.node.hidden = town ? !(entry.isGroup ? counts.groups : counts.keys)[entry.key] : entry.hidden;
    });
  }

  // The six highlights, in order; a category with none tops up from the biggest of the others.
  var HIGH = ["trees", "pubs", "cafes", "plaques", "historic", "bus"];
  var MORE = ["restaurants", "shops", "monuments", "churches", "parking", "underground"];
  var chipSource = {};
  HIGH.concat(MORE).forEach(function (key) {
    var link = inventory.querySelector('[data-inventory-key="' + key + '"] dt a');
    chipSource[key] = { label: link.textContent.trim(), icon: link.querySelector("img").getAttribute("src") };
  });
  var chipFigures = {}, chipLinks = {}, chipSignature = "", announced = false;
  // The forest's own figures, read once from the page as it was served.
  var forestTotal = figures[0].target;
  var forestKeys = {};
  Array.prototype.forEach.call(inventory.querySelectorAll("[data-inventory-key]"), function (row) {
    forestKeys[row.getAttribute("data-inventory-key")] = Number(row.querySelector("dd").textContent.replace(/,/g, ""));
  });
  function showChips(keys, instant, slug) {
    var pages = slug && townCounts[slug] ? townCounts[slug].pages : null;
    var picked = HIGH.filter(function (k) { return keys[k] > 0; });
    if (picked.length < 6) {
      MORE.filter(function (k) { return keys[k] > 0; }).sort(function (a, b) { return keys[b] - keys[a]; })
        .slice(0, 6 - picked.length).forEach(function (k) { picked.push(k); });
    }
    var signature = picked.join();
    var created = signature !== chipSignature;
    if (created) {
      chipSignature = signature;
      chipFigures = {};
      chipLinks = {};
      chipList.replaceChildren();
      picked.forEach(function (key) {
        var li = document.createElement("li");
        li.className = "map-chip";
        var img = document.createElement("img");
        img.src = chipSource[key].icon;
        img.alt = "";
        var strong = document.createElement("strong");
        var name = document.createElement("span");
        name.textContent = chipSource[key].label;
        var a = document.createElement("a");
        a.append(img, strong, name);
        li.appendChild(a);
        chipLinks[key] = a;
        chipList.appendChild(li);
        var f = { node: strong, shown: keys[key], target: keys[key], from: keys[key], start: null };
        strong.textContent = fmt(keys[key]);
        chipFigures[key] = f;
      });
    }
    picked.forEach(function (key) {
      chipLinks[key].setAttribute("href", categoryHref(key, pages));
      if (!created) setFigure(chipFigures[key], keys[key], instant);
    });
  }

  /* ----- what to show for the current view ----- */

  function summarise(decision, rect) {
    if (decision.mode === "town") {
      var town = townCounts[decision.slug];
      return { mode: "town", slug: decision.slug, counts: town, headline: town.total, towns: decision.towns };
    }
    if (decision.mode === "forest") return { mode: "forest", slug: "", counts: null, headline: forestTotal, towns: decision.towns };
    var found = window.PlaceGridCount.countInBounds(grid, boundsOf(map, rect));
    return {
      mode: "view", slug: "", towns: decision.towns, headline: approx(found.total),
      counts: { total: found.total, groups: found.byGroup, keys: found.byKey, always: found.byKey.always || 0 }
    };
  }

  function render(info, instant) {
    var town = info.mode === "town";
    var name = town ? map.towns.filter(function (t) { return t.slug === info.slug; })[0].name : "";
    var data = info.counts;
    // The icon beside the total: the forest's mark, or a town's badge.
    if (town) {
      var badge = items[info.slug].badge;
      if (sign.getAttribute("src") !== badge.src) { sign.setAttribute("srcset", badge.srcset); sign.setAttribute("src", badge.src); }
    } else if (sign.getAttribute("src") !== forest.sign) {
      sign.removeAttribute("srcset");
      sign.setAttribute("src", forest.sign);
    }
    panel.setAttribute("data-state", info.mode);
    var names = info.towns.map(function (t) { return t.name; });
    var inView = names.length ? "Towns in view: " + names.slice(0, 3).join(", ") + (names.length > 3 ? " and " + (names.length - 3) + " more" : "") : "No towns in view";
    panel.setAttribute("aria-label", town ? name + ": places on the map" : info.mode === "view" ? "Places in view on the map" : "Places across the forest");
    text(label, town ? "In " + name : info.mode === "view" ? "In view \u00b7 about" : forest.label);
    back.hidden = !town;
    // Figures.
    figures.forEach(function (f) {
      var value = data ? f.read(data) : Number(f.forest.replace(/,/g, ""));
      // In view, the headline is rounded and everything else is the grid's own count, so rows still add up.
      if (info.mode === "view" && f === figures[0]) value = info.headline;
      setFigure(f, value, instant);
    });
    showChips(data ? data.keys : forestKeys, instant, town ? info.slug : "");
    showCategories(town ? info.slug : "", data);
    // Links.
    // One call to action that follows the view: a town opens that town, anything else opens the whole forest.
    text(appLink, town ? "Open " + name + " in the app" : intoApp.text);
    appLink.setAttribute("href", town ? "/places/" + info.slug + "/" : intoApp.href);
    // Said once the visitor stops, so it never chatters while a map is dragged.
    clearTimeout(liveTimer);
    liveTimer = setTimeout(function () {
      // Nothing is announced until the visitor has changed something.
      if (!announced && info.mode === "forest") return;
      announced = true;
      live.textContent = town ? name + " selected. " + fmt(info.headline) + " places."
        : info.mode === "view" ? "In view, about " + fmt(info.headline) + " places. " + inView + "."
        : "Showing the whole forest, " + fmt(forestTotal) + " places.";
    }, 450);
  }

  /* ----- the map ----- */

  function svg(name, attributes) {
    var node = document.createElementNS(NS, name);
    Object.keys(attributes || {}).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    return node;
  }

  function region() {
    var w = host.clientWidth, h = host.clientHeight;
    if (phone.matches) return regionOf(w, h, { t: 12, l: 12, r: 12, b: 64 });
    // The floating panel covers the stage's right side: the map is what is left of it.
    var cover = w - (panel.getBoundingClientRect().left - host.getBoundingClientRect().left) + 16;
    return regionOf(w, h, { t: 16, l: 20, r: Math.max(0, cover), b: 16 });
  }

  function pillSize(item) {
    var compact = host.clientWidth < 350;
    var badgeW = compact ? 22 : 26;
    var width = Math.ceil(compact ? 13 + item.textWidth + 10 : 16 + item.textWidth + 14);
    var l = item.town.left ? -width : -badgeW / 2;
    var r = item.town.left ? badgeW / 2 : width;
    return { width: width, l: l, r: r, compact: compact, badgeW: badgeW, badgeH: compact ? 30 : 36 };
  }

  function buildPills() {
    map.towns.forEach(function (town) {
      var item = items[town.slug];
      var g = item.pill;
      g.replaceChildren();
      var left = town.left;
      var t = svg("text", { "class": "pill-text", "text-anchor": left ? "end" : "start", y: 0 });
      t.textContent = town.name;
      var inner = svg("g", { "class": "pill" });
      var bg = svg("rect", { "class": "pill-bg", height: PILL_H, y: -PILL_H / 2, rx: PILL_H / 2 });
      inner.append(bg, t);
      g.appendChild(inner);
      var width = 0;
      try { width = t.getComputedTextLength(); } catch (e) { width = 0; }
      item.textWidth = width || town.name.length * 7.6;
      var size = pillSize(item);
      var img = svg("image", { href: item.badge.src.replace("-96", "-192"), width: size.badgeW, height: size.badgeH, x: -size.badgeW / 2, y: -size.badgeH / 2 });
      inner.appendChild(img);
      t.setAttribute("x", size.compact ? (left ? -14 : 14) : (left ? -17 : 17));
      bg.setAttribute("x", left ? -size.width : 0);
      bg.setAttribute("width", size.width);
      // The 44px hit area, wider than the pill's drawing.
      g.insertBefore(svg("rect", { "class": "pill-hit", x: size.l, y: -HIT_H / 2, width: size.r - size.l, height: HIT_H }), inner);
      item.extent = { l: size.l, r: size.r };
    });
  }

  function extentFor(towns, box) {
    return function (k) {
      var x0 = k * box[0], y0 = k * box[1], x1 = k * box[2], y1 = k * box[3];
      towns.forEach(function (town) {
        var e = items[town.slug].extent, ax = k * town.at[0], ay = k * town.at[1];
        x0 = Math.min(x0, ax + e.l); x1 = Math.max(x1, ax + e.r);
        y0 = Math.min(y0, ay - HIT_H / 2); y1 = Math.max(y1, ay + HIT_H / 2);
      });
      return [x0, y0, x1, y1];
    };
  }

  function townBox(town) { return town.bbox; }
  function townView(town) { return fitBox(townBox(town), region(), 0.9, extentFor([town], townBox(town))); }

  function computeLimits() {
    var R = region();
    var home = fitBox(map.box, R, 1, extentFor(map.towns, map.box));
    var best = 0;
    map.towns.forEach(function (town) {
      best = Math.max(best, fitBox(town.bbox, R, 0.9, extentFor([town], town.bbox)).k, fitBox(town.bbox, R, 0.96).k);
    });
    limits = { home: home, kmin: home.k, kmax: Math.max(best * 1.15, home.k * 3) };
  }

  function clamp(v) { return clampView(v, limits, map.box, region()); }

  function apply(next) {
    view = next;
    layer.style.transform = "translate(" + next.tx.toFixed(2) + "px, " + next.ty.toFixed(2) + "px) scale(" + next.k.toFixed(4) + ")";
    var W = host.clientWidth, H = host.clientHeight;
    map.towns.forEach(function (town) {
      var item = items[town.slug];
      var x = next.tx + next.k * town.at[0], y = next.ty + next.k * town.at[1];
      item.pill.style.transform = "translate(" + Math.round(x) + "px, " + Math.round(y) + "px)";
      var off = x + item.extent.r < 0 || x + item.extent.l > W || y < -20 || y > H + 20;
      if (off !== item.off) { item.off = off; item.pill.style.visibility = off ? "hidden" : ""; refreshTab(item); }
    });
    hideTip();
    var atMin = next.k <= limits.kmin * 1.002;
    homeButton.setAttribute("aria-disabled", String(atMin && !pinned && mode === "forest"));
    queueEmit();
  }

  function queueEmit() {
    if (emitQueued) return;
    emitQueued = true;
    requestAnimationFrame(emit);
  }

  // Elements of the map that are for a town other than the one shown are taken out of the way.
  function refreshTab(item) {
    var out = item.off || (mode === "town" && item.town.slug !== shown);
    item.pill.setAttribute("tabindex", out ? "-1" : "0");
    if (mode === "town" && item.town.slug !== shown) item.pill.setAttribute("aria-hidden", "true");
    else item.pill.removeAttribute("aria-hidden");
  }

  function emit() {
    emitQueued = false;
    var R = region();
    var rect = visibleRect(view, R);
    var decision = decide(map, rect, { pinned: pinned, previous: mode });
    mode = decision.mode;
    shown = decision.slug;
    var info = summarise(decision, rect);
    svgRoot.classList.toggle("is-filtered", mode === "town");
    map.towns.forEach(function (town) {
      var item = items[town.slug];
      var on = mode === "town" && town.slug === shown;
      item.area.classList.toggle("is-selected", on);
      item.pill.classList.toggle("is-selected", on);
      item.pill.setAttribute("aria-pressed", String(on));
      refreshTab(item);
    });
    if (mode === "town") layer.appendChild(items[shown].area);
    var instant = instantNext;
    instantNext = false;
    render(info, instant);
    host.classList.toggle("is-zoomed", view.k > limits.kmin * 1.03);
    homeButton.setAttribute("aria-disabled", String(view.k <= limits.kmin * 1.002 && !pinned && mode === "forest"));
  }

  /* ----- motion ----- */

  function stopAnimation() { if (animation) { cancelAnimationFrame(animation); animation = 0; } }

  // One eased move to the target (instant under reduced motion), travelling in log scale so zooms feel even.
  function animateTo(target, duration) {
    target = clamp(target);
    stopAnimation();
    if (!duration || quiet.matches) { apply(target); return; }
    var R = region();
    var from = view, c0 = centreOf(from, R), c1 = centreOf(target, R), t0 = null;
    var l0 = Math.log(from.k), l1 = Math.log(target.k);
    function step(now) {
      if (t0 === null) t0 = now;
      var p = Math.min(1, (now - t0) / duration), e = 1 - Math.pow(1 - p, 3);
      if (p >= 1) { animation = 0; apply(target); return; }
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
  function goHome() { pinned = ""; goal = null; animateTo(limits.home, 520); }
  function select(slug) {
    if (!items[slug]) { goHome(); return; }
    pinned = slug;
    goal = null;
    animateTo(townView(items[slug].town), 560);
  }
  function pick(slug) { if (shown === slug && mode === "town") goHome(); else select(slug); }

  /* ----- drawing ----- */

  function hideTip() { if (tipBox) tipBox.classList.remove("is-on"); }
  function showTip(slug) {
    var item = items[slug];
    if (!item || mode === "town") { hideTip(); return; }
    tipText.textContent = item.town.name + " \u00b7 " + fmt(townCounts[slug].total);
    var width = 0;
    try { width = tipText.getComputedTextLength(); } catch (e) { width = 0; }
    if (!width) width = tipText.textContent.length * 7;
    var boxW = Math.round(width + 20);
    var ax = view.tx + view.k * item.town.at[0], ay = view.ty + view.k * item.town.at[1];
    var x = Math.max(6, Math.min(host.clientWidth - boxW - 6, ax + (item.extent.l + item.extent.r) / 2 - boxW / 2));
    var y = ay - PILL_H / 2 - 36;
    if (y < 6) y = ay + PILL_H / 2 + 8;
    tipBox.firstChild.setAttribute("width", boxW);
    tipBox.style.transform = "translate(" + x.toFixed(1) + "px, " + y.toFixed(1) + "px)";
    tipBox.classList.add("is-on");
  }
  function hover(slug, on, withTip) {
    var item = items[slug];
    if (!item) return;
    item.area.classList.toggle("is-hover", on);
    item.pill.classList.toggle("is-hover", on);
    if (on && withTip !== false) showTip(slug); else if (!on) hideTip();
  }

  var homeButton = null;
  var dragging = false, swallow = false;

  // The forest's land sits under the towns, in the same layer so it pans and zooms with them. Purely decorative.
  // It arrives on its own, after the towns have drawn, and is projected exactly as the towns are.
  function addForest(rings) {
    if (!map || !layer || !rings) return;
    var shapes = layoutTowns(towns, rings).forest;
    if (!shapes.length) return;
    var land = svg("path", { "class": "map-forest", "aria-hidden": "true", d: shapes.map(function (ring) {
      return "M" + ring.map(function (p) { return p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("L") + "Z";
    }).join("") });
    layer.insertBefore(land, layer.firstChild);
  }

  function draw() {
    map = layoutTowns(towns);
    host.querySelectorAll("[data-map-loading]").forEach(function (node) { node.remove(); });
    host.removeAttribute("aria-busy");
    svgRoot = svg("svg", { "class": "map-svg", focusable: "false" });
    layer = svg("g", { "class": "map-layer" });
    var pills = svg("g", { "class": "map-pills" });
    tipBox = svg("g", { "class": "map-tip", "aria-hidden": "true" });
    tipBox.appendChild(svg("rect", { "class": "map-tip-bg", height: 28, rx: 9 }));
    tipText = svg("text", { "class": "map-tip-text", x: 10, y: 14 });
    tipBox.appendChild(tipText);
    svgRoot.append(layer, pills, tipBox);
    host.appendChild(svgRoot);

    var order = map.towns.slice().sort(function (a, b) { return a.at[1] - b.at[1]; }); // north to south = tab order
    map.towns.forEach(function (town) {
      var area = svg("path", { "class": "town-map-area", d: "M" + town.points.map(function (p) { return p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("L") + "Z", "data-town": town.slug });
      layer.appendChild(area);
      var src = "assets/home/town-badges/" + town.slug + "-96.png";
      items[town.slug] = {
        town: town, area: area, off: false, textWidth: 40, extent: { l: -13, r: 80 },
        badge: { src: src, srcset: src + " 1x, assets/home/town-badges/" + town.slug + "-192.png 2x" }
      };
      area.addEventListener("pointerenter", function (e) { if (isMouse(e) && !dragging) hover(town.slug, true, false); });
      area.addEventListener("pointerleave", function (e) { if (isMouse(e)) hover(town.slug, false); });
      area.addEventListener("click", function (e) { e.stopPropagation(); if (e.detail < 2) pick(town.slug); });
    });
    order.forEach(function (town) {
      var item = items[town.slug];
      var g = svg("g", {
        "class": "map-pill", "data-town": town.slug, role: "button", tabindex: "0", "aria-pressed": "false",
        "aria-label": town.name + ", " + fmt(townCounts[town.slug].total) + " places"
      });
      pills.appendChild(g);
      item.pill = g;
      g.addEventListener("pointerenter", function (e) { if (isMouse(e) && !dragging) hover(town.slug, true); });
      g.addEventListener("pointerleave", function (e) { if (isMouse(e)) hover(town.slug, false); });
      g.addEventListener("click", function (e) { e.stopPropagation(); if (e.detail < 2) pick(town.slug); });
      g.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pick(town.slug); }
      });
      // Only keyboard focus shows the tooltip and light, so a click does not leave a town gold.
      g.addEventListener("focus", function () { if (g.matches(":focus-visible")) hover(town.slug, true); });
      g.addEventListener("blur", function () { hover(town.slug, false); });
    });
    svgRoot.addEventListener("click", function () { if (mode === "town") goHome(); });
    buildPills();
    controls();
    gestures();
    relayout(true);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { buildPills(); relayout(false); });
    if (window.ResizeObserver) new ResizeObserver(function () { if (host.clientWidth) { buildPills(); relayout(false); } }).observe(host);
    // Only now has the map drawn, so only now do the plain town links give way.
    list.hidden = true;
    app.classList.add("is-drawn");
  }

  function isMouse(e) { return e.pointerType === "mouse" || e.pointerType === "pen"; }

  function relayout(first) {
    if (!map || !host.clientWidth || !host.clientHeight) return;
    var wasHome = !limits || view.k <= limits.kmin * 1.01;
    computeLimits();
    stopAnimation();
    instantNext = first;
    if (pinned) apply(clamp(townView(items[pinned].town)));
    else if (wasHome) apply(limits.home);
    else apply(clamp(view));
  }

  /* ----- controls: the recentre button, and on phones Explore / Done ----- */

  function button(className, labelText, html, onClick) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = className;
    b.setAttribute("aria-label", labelText);
    b.title = labelText;
    b.innerHTML = html;
    b.addEventListener("click", function (e) { e.stopPropagation(); if (b.getAttribute("aria-disabled") !== "true") onClick(); });
    return b;
  }

  function controls() {
    var group = document.createElement("div");
    group.className = "map-ctl";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Map view");
    var icon = function (d) { return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'; };
    homeButton = button("map-ctl-btn", "Show the whole forest", icon("M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"), function () { goHome(); });
    group.append(homeButton);
    host.appendChild(group);

    var explore = document.createElement("button");
    explore.type = "button";
    explore.className = "map-explore";
    explore.setAttribute("data-map-explore", "");
    explore.textContent = "Explore the map";
    var done = document.createElement("button");
    done.type = "button";
    done.className = "map-explore map-done";
    done.setAttribute("data-map-done", "");
    done.textContent = "Done";
    done.hidden = true;
    explore.addEventListener("click", function (e) { e.stopPropagation(); setActive(true); });
    done.addEventListener("click", function (e) { e.stopPropagation(); setActive(false); });
    host.append(explore, done);
    host.exploreButtons = { explore: explore, done: done };

    var hint = document.createElement("p");
    hint.className = "map-hint";
    hint.setAttribute("data-map-hint", "");
    hint.setAttribute("aria-hidden", "true");
    hint.textContent = /Mac|iPhone|iPad/.test(navigator.platform || "") ? "Use \u2318 + scroll to zoom" : "Use Ctrl + scroll to zoom";
    host.appendChild(hint);
    host.hint = hint;

    host.setAttribute("tabindex", "0");
    host.setAttribute("role", "group");
    host.setAttribute("aria-roledescription", "map");
    host.setAttribute("aria-label", "Map of the forest and its towns. Arrow keys pan, plus and minus zoom, double-click or double-tap zooms in, zero shows the whole forest.");
    host.classList.add("is-enhanced");
    syncGate();
    if (gated.addEventListener) gated.addEventListener("change", syncGate);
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
    if (!gated.matches) active = false;
    setActive(active);
  }

  /* ----- gestures: one pointer pans, two pinch, Ctrl/Cmd + wheel zooms, a double-click or double-tap zooms in one step ----- */

  function gestures() {
    var pointers = new Map(), g = null;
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
      if (e.target.closest && e.target.closest(".map-ctl, .map-explore")) return;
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
    host.addEventListener("click", function (e) { if (swallow && !(e.target.closest && e.target.closest(".map-ctl, .map-explore"))) { e.stopPropagation(); e.preventDefault(); } }, true);
    host.addEventListener("dragstart", function (e) { e.preventDefault(); });
    host.addEventListener("wheel", function (e) {
      // Plain scrolling belongs to the page; zooming needs Ctrl (or Cmd), and a hint says so.
      if (!(e.ctrlKey || e.metaKey)) { if (!gated.matches) flashHint(); return; }
      var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      if (!dy) return;
      e.preventDefault();
      pinned = "";
      var p = local(e);
      zoomAt(p[0], p[1], Math.exp(-dy * 0.01), Math.abs(dy) >= 50 ? 160 : 0);
    }, { passive: false });
    // The single-pointer way to zoom in (no pinch or wheel needed): one step about the pointer. The recentre button zooms out.
    // A phone's map ignores it until Explore is on, so a double-tap on the page never zooms the map by surprise.
    host.addEventListener("dblclick", function (e) {
      if (e.target.closest && e.target.closest(".map-ctl, .map-explore, .map-pill, path.town-map-area")) return;
      if (touchFirst.matches && !active) return;
      e.preventDefault();
      var p = local(e);
      pinned = "";
      zoomAt(p[0], p[1], 1.5, 280);
    });
    host.addEventListener("keydown", function (e) {
      if (e.target !== host && !(e.target.closest && e.target.closest(".map-pill"))) return;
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
    if (e.key !== "Escape" || !map) return;
    if (active) { setActive(false); return; }
    if (mode !== "forest" || pinned || (view && limits && view.k > limits.kmin * 1.002)) { goHome(); }
  });
  // Back hides itself, so focus moves on to the town just left (or the map if that pill is not on screen).
  back.addEventListener("click", function () {
    var left = items[shown] || items[pinned];
    goHome();
    if (left && !left.off) {
      left.pill.removeAttribute("aria-hidden");
      left.pill.setAttribute("tabindex", "0");
      left.pill.focus({ preventScroll: true });
    }
    if (!left || document.activeElement !== left.pill) host.focus({ preventScroll: true });
  });

  /* ----- the phone's sheet: the full breakdown opens inside it, so the page grows and nothing scrolls inside ----- */

  more.addEventListener("click", function () {
    var open = more.getAttribute("aria-expanded") !== "true";
    more.setAttribute("aria-expanded", String(open));
    panel.classList.toggle("is-open", open);
    if (open) inventory.querySelectorAll("details").forEach(function (d) { d.open = true; });
  });

  /* ----- start-up ----- */

  var towns = null;

  // On a phone the chip row scrolls sideways; its links are focusable, so the keyboard reaches (and scrolls to) every chip.
  function syncChipRow() {
    chipList.setAttribute("aria-label", phone.matches ? "Top categories" : "Highlights");
  }

  // The categories, the summary and the map's frame are on the page already; script adds the chips and the map.
  function enhance() {
    app.classList.add("is-enhanced");
    host.hidden = false;
    chipList.hidden = false;
    syncChipRow();
    if (phone.addEventListener) phone.addEventListener("change", syncChipRow);
    more.hidden = false;
    // The plain town links stay until the map has drawn, so a visitor is never left with neither.
    host.setAttribute("aria-busy", "true");
    var loading = document.createElement("p");
    loading.className = "map-loading";
    loading.setAttribute("data-map-loading", "");
    loading.setAttribute("role", "status");
    loading.textContent = "Loading the map\u2026";
    host.appendChild(loading);
    var first = inventory.querySelector("details");
    if (first && !phone.matches) first.open = true;
    showChips(forestKeys, true);
  }

  // Only the map is lost: the summary and links stay, and the plain town links come back.
  function mapUnavailable() {
    map = null;
    host.replaceChildren();
    var note = document.createElement("p");
    note.textContent = "The map could not load.";
    host.appendChild(note);
    host.removeAttribute("aria-busy");
    host.removeAttribute("role");
    host.removeAttribute("aria-label");
    host.removeAttribute("aria-roledescription");
    host.removeAttribute("tabindex");
    host.classList.add("is-unavailable");
    app.classList.remove("is-drawn");
    app.classList.add("is-unavailable");
    list.hidden = false;
  }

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
    // The forest's land is only a backdrop: it never holds the towns back, and if it cannot be had the towns stay without it.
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

  // Reserve the space now, while the section is still below the fold, so nothing jumps when it draws.
  enhance();
  observer.observe(host);
})();
