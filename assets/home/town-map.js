/*
 * Marketing homepage only: a small map of the towns beside the "Browse places" list. It is a pointer
 * teaser, so it is hidden from assistive technology and the list stays the keyboard route. Without
 * JavaScript, or if anything here is unavailable or fails, the container stays hidden.
 */
(function () {
  "use strict";

  var MAX_POINTS = 150;
  var WIDTH = 1000;
  var MARGIN = 30;
  var TIMEOUT_MS = 10000;
  // Each name sits inside its own town's outline: moved from the town's centre (map units), shrunk where
  // the town is too narrow for it, and Leytonstone, narrower than its name, hyphenated over two lines.
  var LABEL_NUDGE = {
    "buckhurst-hill": [-8, 0], "theydon-bois": [-26, 4], chingford: [-30, 0], woodford: [7, 143],
    wanstead: [48, 125], leytonstone: [-31, 43], "high-beach": [-15, 0]
  };
  var LABEL_SIZE = { "buckhurst-hill": 38, woodford: 32, leytonstone: 38 };
  var LABEL_LINES = { leytonstone: ["Leyton-", "stone"] };

  // Equirectangular, with longitude shrunk by the cosine of the mean latitude, fitted to all the bounds.
  function layoutTowns(towns) {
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
      return [
        Math.round((MARGIN + (lon - west) * shrink * scale) * 10) / 10,
        Math.round((MARGIN + (north - lat) * scale) * 10) / 10
      ];
    }
    return {
      width: WIDTH,
      height: Math.ceil(2 * MARGIN + (north - south) * scale),
      towns: towns.map(function (town) {
        var step = Math.ceil(town.border.length / MAX_POINTS);
        return {
          slug: town.slug,
          name: town.name,
          points: town.border.filter(function (_, i) { return i % step === 0; })
            .map(function (point) { return project(point[0], point[1]); }),
          label: project(town.centre.lon, town.centre.lat).map(function (value, i) {
            return value + (LABEL_NUDGE[town.slug] ? LABEL_NUDGE[town.slug][i] : 0);
          })
        };
      })
    };
  }

  if (typeof module === "object" && module.exports) module.exports = { layoutTowns: layoutTowns };
  if (typeof document === "undefined") return;

  var container = document.querySelector("[data-town-map]");
  if (!container || !window.fetch || !window.AbortController || !("IntersectionObserver" in window)) return;

  function svg(name, attributes) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.keys(attributes).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    return node;
  }

  function draw(towns) {
    var map = layoutTowns(towns);
    var root = svg("svg", { viewBox: "0 0 " + map.width + " " + map.height, "aria-hidden": "true", focusable: "false" });
    var names = [];
    function link(town) {
      return svg("a", { href: "/places/" + town.slug + "/", tabindex: "-1" });
    }
    // Areas first, then every name, so no town's area covers another's name.
    map.towns.forEach(function (town) {
      var area = svg("path", { "class": "town-map-area", d: "M" + town.points.join("L") + "Z" });
      var areaLink = link(town);
      areaLink.appendChild(area);
      root.appendChild(areaLink);
      var label = svg("text", { x: town.label[0], y: town.label[1] });
      // One word to a line, so a long name stays within its town.
      if (LABEL_SIZE[town.slug]) label.style.fontSize = LABEL_SIZE[town.slug] + "px";
      var lines = LABEL_LINES[town.slug] || town.name.split(" ");
      lines.forEach(function (text, i) {
        var line = svg("tspan", { x: town.label[0], dy: i ? "1.1em" : (lines.length - 1) * -0.55 + "em" });
        line.textContent = text;
        if (i && !LABEL_LINES[town.slug]) label.appendChild(document.createTextNode(" "));
        label.appendChild(line);
      });
      var labelLink = link(town);
      labelLink.appendChild(label);
      // Pointing at a name lights its town, as pointing at the area does.
      labelLink.addEventListener("pointerenter", function () { area.classList.add("is-hover"); });
      labelLink.addEventListener("pointerleave", function () { area.classList.remove("is-hover"); });
      names.push(labelLink);
    });
    names.forEach(function (name) { root.appendChild(name); });
    container.appendChild(root);
  }

  var observer = new IntersectionObserver(function (entries) {
    if (!entries.some(function (entry) { return entry.isIntersecting; })) return;
    observer.disconnect();
    var controller = new AbortController();
    var timeout = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
    fetch("/data/towns.json", { signal: controller.signal })
      .then(function (response) {
        if (!response.ok) throw new Error("Town data unavailable");
        return response.json();
      })
      .then(function (data) { draw(data.towns); })
      .catch(function () { container.hidden = true; })
      .then(function () { clearTimeout(timeout); });
  }, { rootMargin: "300px 0px" });

  // Reserve the space now, while the block is still below the fold, so nothing jumps when it draws.
  container.hidden = false;
  observer.observe(container);
})();
