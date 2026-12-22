/*
 * Marketing homepage only: the interactive part of "What's on the map", one panel like the app's. It starts on the
 * whole forest; choosing a town (its row, or the map) zooms the map and opens that town in the panel: its badge, name
 * and tagline in the header, a sneak peek, its counts and its category pages (all from the generated #townCounts
 * block). The places themselves are in the app, so anything more is a link into it. The map is a pointer extra, hidden from assistive technology: the rows are the keyboard route.
 * Without JavaScript the page stays as written: the town links and the whole-forest counts. If the outlines cannot
 * be loaded, only the map is lost.
 */
(function () {
  "use strict";

  var MAX_POINTS = 150;
  var WIDTH = 1000;
  var MARGIN = 30;
  var TIMEOUT_MS = 10000;
  var ZOOM_FILL = 0.84;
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

  // The scale and shift that centre one town's outline in the frame, filling most of it.
  function zoomFor(points, width, height) {
    var xs = points.map(function (p) { return p[0]; });
    var ys = points.map(function (p) { return p[1]; });
    var west = Math.min.apply(null, xs), east = Math.max.apply(null, xs);
    var north = Math.min.apply(null, ys), south = Math.max.apply(null, ys);
    var k = Math.min(width / (east - west), height / (south - north)) * ZOOM_FILL;
    return { k: k, x: width / 2 - k * (west + east) / 2, y: height / 2 - k * (north + south) / 2 };
  }

  // "A", "A and B", "A, B and C".
  function joinNames(names) {
    return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  if (typeof module === "object" && module.exports) module.exports = { layoutTowns: layoutTowns, zoomFor: zoomFor };
  if (typeof document === "undefined") return;

  var app = document.querySelector("[data-map-app]");
  var countsBlock = document.getElementById("townCounts");
  if (!app || !countsBlock || !window.fetch || !window.AbortController || !("IntersectionObserver" in window)) return;

  var find = function (selector) { return app.querySelector(selector); };
  var container = find("[data-town-map]");
  var filter = find("[data-town-filter]");
  var list = find("[data-town-list]");
  var title = find("[data-map-title]");
  var sub = find("[data-map-sub]");
  var sign = find(".map-app-head img");
  var taste = find("[data-town-taste]");
  var placesLink = find('[data-cta="places"]');
  var nearbyLink = find('[data-cta="nearby"]');
  var intoApp = { text: nearbyLink.textContent, href: nearbyLink.getAttribute("href") };
  var buttons = Array.prototype.slice.call(filter.querySelectorAll("button"));
  var inventory = find(".map-inventory");
  var townCounts = JSON.parse(countsBlock.textContent);
  var towns = null, rendered = false, lights = {}, selected = "", fromMap = false, map = null, layer = null;
  var forest = { title: title.textContent, sub: sub.textContent, sign: sign.getAttribute("src"), places: placesLink.textContent };

  // Every figure in the category inventory, with the whole-forest text it started with.
  var figures = [];
  function figure(selector, read) {
    var node = inventory.querySelector(selector);
    if (node) figures.push({ node: node, forest: node.textContent, read: read });
  }
  figure(".inventory-total > strong", function (c) { return c.total; });
  figure("[data-inventory-always] > strong", function (c) { return c.always; });
  Array.prototype.forEach.call(inventory.querySelectorAll("[data-inventory-group]"), function (group) {
    var key = group.getAttribute("data-inventory-group");
    figure('[data-inventory-group="' + key + '"] h3 strong', function (c) { return c.groups[key]; });
  });
  Array.prototype.forEach.call(inventory.querySelectorAll("[data-inventory-key]"), function (row) {
    var key = row.getAttribute("data-inventory-key");
    figure('[data-inventory-key="' + key + '"] dd', function (c) { return c.keys[key]; });
  });
  var totalNode = inventory.querySelector(".inventory-total > strong");
  var totalLabel = inventory.querySelector(".inventory-total > span");
  var forestLabel = totalLabel.textContent;

  // Each group and category: its forest-wide link and visibility, and what a town's page map calls it.
  var categories = Array.prototype.map.call(inventory.querySelectorAll("[data-inventory-group], [data-inventory-key]"), function (node) {
    var isGroup = node.hasAttribute("data-inventory-group");
    var link = node.querySelector(isGroup ? "h3 a" : "dt a");
    return {
      node: node, link: link, href: link.getAttribute("href"), hidden: node.hidden, isGroup: isGroup,
      key: node.getAttribute(isGroup ? "data-inventory-group" : "data-inventory-key")
    };
  });

  // In a town a category links to that town's own page or, where there is none, nowhere; empty ones are left out.
  function showCategories() {
    var counts = townCounts[selected];
    categories.forEach(function (entry) {
      var href = counts ? counts.pages[entry.key] : entry.href;
      if (href) entry.link.setAttribute("href", href);
      else entry.link.removeAttribute("href");
      entry.node.hidden = counts ? !(entry.isGroup ? counts.groups : counts.keys)[entry.key] : entry.hidden;
    });
  }

  // Assigns only a real change, so the live header announces nothing the visitor did not ask for.
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function paragraph(text) {
    var node = document.createElement("p");
    node.textContent = text;
    return node;
  }

  // The categories the peek shows as chips, in order; their icon and figure are read from the inventory rows, so the
  // chips follow whatever town is chosen.
  var CHIP_KEYS = ["trees", "pubs", "cafes", "plaques", "historic", "bus"];

  function chips() {
    var row = document.createElement("div");
    row.className = "town-chips";
    CHIP_KEYS.forEach(function (key) {
      var source = inventory.querySelector('[data-inventory-key="' + key + '"]');
      if (!source || source.hidden) return;
      var amount = source.querySelector("dd").textContent;
      if (amount === "0") return;
      var link = source.querySelector("dt a");
      var label = link.textContent.trim();
      var chip = document.createElement("span");
      chip.className = "town-chip";
      chip.title = label;
      var icon = document.createElement("img");
      icon.src = link.querySelector("img").getAttribute("src");
      icon.alt = "";
      var count = document.createElement("strong");
      count.textContent = amount;
      var name = document.createElement("span");
      name.className = "map-app-sr";
      name.textContent = " " + label;
      chip.append(icon, count, name);
      row.appendChild(chip);
    });
    return row;
  }

  function showTaste() {
    if (!selected) {
      taste.replaceChildren(paragraph("Choose a town to peek inside."), chips());
      return;
    }
    var town = townCounts[selected];
    var count = town.keys.trees;
    var trees = count
      ? count.toLocaleString("en-GB") + (count === 1 ? " veteran tree" : " veteran trees") + " on the register."
      : "No veteran trees on the register here.";
    taste.replaceChildren(paragraph(trees), paragraph("Next to " + joinNames(town.neighbours) + "."));
    if (fromMap) taste.appendChild(paragraph("Tap the town again to open it."));
    taste.appendChild(chips());
  }

  // A brief highlight on the inventory's total when it changes town; reduced motion gets none.
  function flashTotal() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    totalNode.classList.remove("is-updated");
    void totalNode.offsetWidth;
    totalNode.classList.add("is-updated");
  }

  // Bring the chosen town's row into view. On a phone the towns are a sideways rail, so only the rail scrolls and the
  // page stays put; from 760px the rail is a column, so the row scrolls into view if it is not fully visible.
  function showSelectedRow(button) {
    if (!window.matchMedia("(max-width: 759px)").matches) { button.scrollIntoView({ block: "nearest" }); return; }
    var rail = filter.querySelector(".town-rows");
    if (!rail || rail.scrollWidth <= rail.clientWidth) return;
    var left = button.parentNode.offsetLeft, width = button.parentNode.offsetWidth;
    if (left >= rail.scrollLeft && left + width <= rail.scrollLeft + rail.clientWidth) return;
    var quiet = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    rail.scrollTo({ left: left - (rail.clientWidth - width) / 2, behavior: quiet ? "auto" : "smooth" });
  }

  function showMap() {
    if (!layer) return;
    var zoom = { k: 1, x: 0, y: 0 };
    Array.prototype.forEach.call(layer.querySelectorAll("[data-town]"), function (node) {
      node.classList.toggle("is-selected", node.getAttribute("data-town") === selected);
    });
    map.towns.forEach(function (town) {
      if (town.slug === selected) zoom = zoomFor(town.points, map.width, map.height);
    });
    layer.style.transform = "translate(" + zoom.x + "px, " + zoom.y + "px) scale(" + zoom.k + ")";
    layer.parentNode.style.setProperty("--zoom", zoom.k);
    layer.parentNode.classList.toggle("is-filtered", !!selected);
  }

  // The header wears the chosen town's badge, from its row; the whole forest has its sign.
  function showSign(button) {
    var badge = button.querySelector("img");
    var src = selected ? badge.getAttribute("src") : forest.sign;
    if (sign.getAttribute("src") === src) return;
    if (selected) sign.setAttribute("srcset", badge.getAttribute("srcset"));
    else sign.removeAttribute("srcset");
    sign.setAttribute("src", src);
  }

  function chosenButton() {
    return buttons.filter(function (b) { return b.getAttribute("data-town") === selected; })[0];
  }

  function render() {
    var button = chosenButton();
    var name = selected ? button.querySelector(".town-row-name").textContent : "";
    buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b === button)); });
    setText(title, selected ? name : forest.title);
    setText(sub, selected ? townCounts[selected].tagline : forest.sub);
    showSign(button);
    placesLink.textContent = selected ? "Open " + name + " places in the app" : forest.places;
    placesLink.setAttribute("href", selected ? "/places/" + selected + "/" : "/places/");
    nearbyLink.textContent = selected ? "Nearby" : intoApp.text;
    nearbyLink.setAttribute("href", selected ? "/places/" + selected + "/nearby/" : intoApp.href);
    var before = totalNode.textContent;
    figures.forEach(function (entry) {
      entry.node.textContent = selected ? entry.read(townCounts[selected]).toLocaleString("en-GB") : entry.forest;
    });
    var wasRendered = rendered;
    if (wasRendered && totalNode.textContent !== before) flashTotal();
    rendered = true;
    totalLabel.textContent = selected ? forestLabel + " in " + name : forestLabel;
    showCategories();
    showTaste();
    showMap();
    // Not on the first draw: that must not scroll the page.
    if (button && wasRendered) showSelectedRow(button);
  }

  // The town rows, map and peek need script; the link list is what the page offers without them.
  function enhance() {
    find(".map-app-view").classList.add("is-enhanced");
    filter.hidden = false;
    container.hidden = false;
    taste.hidden = false;
    list.hidden = true;
    // Each row carries its town's total, so the list reads as data and not only names.
    buttons.forEach(function (button) {
      var slug = button.getAttribute("data-town");
      var total = slug ? townCounts[slug].total : figures[0].forest;
      var amount = document.createElement("span");
      amount.className = "town-row-count";
      amount.textContent = (slug ? total.toLocaleString("en-GB") : total) + " places";
      button.insertBefore(amount, button.querySelector(".town-row-chevron"));
      // Pointing at or keyboard-focusing a row lights that town on the map, as pointing at the map does.
      function light(on) { if (slug && lights[slug]) lights[slug](on); }
      button.addEventListener("pointerenter", function () { light(true); });
      button.addEventListener("pointerleave", function () { light(false); });
      // Only keyboard focus lights the town, so a mouse click does not leave it gold.
      button.addEventListener("focus", function () { if (button.matches(":focus-visible")) light(true); });
      button.addEventListener("blur", function () { light(false); });
    });
  }

  function svg(name, attributes) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.keys(attributes).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    return node;
  }

  function draw() {
    map = layoutTowns(towns);
    var root = svg("svg", { viewBox: "0 0 " + map.width + " " + map.height, "aria-hidden": "true", focusable: "false" });
    layer = svg("g", { "class": "town-map-layer" });
    var names = [];
    function link(town) {
      return svg("a", { href: "/places/" + town.slug + "/", tabindex: "-1", "data-town": town.slug });
    }
    // Areas first, then every name, so no town's area covers another's name.
    map.towns.forEach(function (town) {
      var area = svg("path", { "class": "town-map-area", d: "M" + town.points.join("L") + "Z" });
      var areaLink = link(town);
      areaLink.appendChild(area);
      layer.appendChild(areaLink);
      var label = svg("text", { x: town.label[0], y: town.label[1] });
      // One word to a line, so a long name stays within its town.
      if (LABEL_SIZE[town.slug]) label.style.setProperty("--label-size", LABEL_SIZE[town.slug] + "px");
      var lines = LABEL_LINES[town.slug] || town.name.split(" ");
      lines.forEach(function (text, i) {
        var line = svg("tspan", { x: town.label[0], dy: i ? "1.1em" : (lines.length - 1) * -0.55 + "em" });
        line.textContent = text;
        if (i && !LABEL_LINES[town.slug]) label.appendChild(document.createTextNode(" "));
        label.appendChild(line);
      });
      var labelLink = link(town);
      labelLink.appendChild(label);
      // Pointing at a town or its name lights both.
      function light(on) { area.classList.toggle("is-hover", on); label.classList.toggle("is-hover", on); }
      lights[town.slug] = light;
      [areaLink, labelLink].forEach(function (pointed) {
        pointed.addEventListener("pointerenter", function () { light(true); });
        pointed.addEventListener("pointerleave", function () { light(false); });
      });
      names.push(labelLink);
    });
    names.forEach(function (name) { layer.appendChild(name); });
    root.appendChild(layer);
    // A first tap chooses the town; tapping the chosen town again, or with a modifier key, follows the link.
    root.addEventListener("click", function (event) {
      var target = event.target.closest("a[data-town]");
      if (!target || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (target.getAttribute("data-town") === selected) return;
      event.preventDefault();
      selected = target.getAttribute("data-town");
      fromMap = true;
      render();
    });
    container.appendChild(root);
  }

  filter.addEventListener("click", function (event) {
    var button = event.target.closest("button");
    if (!button) return;
    selected = button.getAttribute("data-town");
    fromMap = false;
    render();
  });

  // Only the map is lost: the rows, peek and links all work from what the page already carries.
  function mapUnavailable() {
    layer = null;
    container.replaceChildren(paragraph("The map could not load."));
    container.removeAttribute("aria-hidden");
    container.classList.add("is-unavailable");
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
      .then(function (data) {
        towns = data.towns;
        draw();
        showMap();
      })
      .catch(mapUnavailable)
      .then(function () { clearTimeout(timeout); });
  }, { rootMargin: "100px 0px" });

  // Reserve the space now, while the section is still below the fold, so nothing jumps when it draws.
  enhance();
  render();
  observer.observe(container);
})();
