const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { sectionTabsMarkup } = require("../js/section-tabs.js");
const { townTabsMarkup } = require("../js/towns.js");

const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const hrefs = { places: "/places/", nearby: "/nearby", walks: "/walks" };
const linksOf = (html) => [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[2], m[1]]);

test("the shared tab strip reads Nearby, Places, Walks (Nearby first) and marks the current one", () => {
  const html = sectionTabsMarkup({ current: "nearby", hrefs, label: "Epping Forest sections", escape });
  assert.deepEqual(linksOf(html), [["Nearby", "/nearby"], ["Places", "/places/"], ["Walks", "/walks"]]);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  assert.match(html, /is-on" href="\/nearby" data-town-tab="nearby" aria-current="page">Nearby</);
});

test("the shared tab strip leaves the Walks tab out when walks are off", () => {
  const html = sectionTabsMarkup({ current: "places", hrefs, label: "x", walks: false, escape });
  assert.deepEqual(linksOf(html).map(([label]) => label), ["Nearby", "Places"]);
});

test("a town page's second tab is About (Nearby comes first), at the town's own address", () => {
  const html = townTabsMarkup({ slug: "loughton", name: "Loughton" }, "about", escape);
  assert.deepEqual(linksOf(html), [["Nearby", "/places/loughton/nearby/"], ["About", "/places/loughton/"], ["Walks", "/places/loughton/walks/"]]);
  assert.match(html, /aria-current="page">About</);
});

test("the homepage tabs are the shared strip without the gated Walks tab", () => {
  const home = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const nav = /<nav class="home-tabs"[^>]*>([\s\S]*?)<\/nav>/.exec(home);
  assert.ok(nav, "the homepage has the tab nav");
  assert.deepEqual(linksOf(nav[1]), linksOf(sectionTabsMarkup({ current: "", hrefs, label: "x", walks: false, escape })));
  assert.ok(!linksOf(nav[1]).some(([label]) => label === "Walks"));
});

// A minimal DOM, enough for installSectionTabSlide: ordered children, ids, animate() recorded per node.
function fakeDom() {
  class El {
    constructor(tag, { cls = [], id = "", tab = "", current = false, text = "", href = "", scope = "" } = {}) {
      this.textContent = text; this.tag = tag; this.nodeType = 1; this.children = []; this.parent = null; this.style = {};
      this.attrs = new Map(); this.animations = [];
      this.classList = { contains: (c) => cls.includes(c) };
      if (id) this.attrs.set("id", id);
      if (tab) this.attrs.set("data-town-tab", tab);
      if (href) this.attrs.set("href", href);
      if (scope) this.attrs.set("data-tab-scope", scope);
      if (current) this.attrs.set("aria-current", "page");
    }
    get isConnected() { return Boolean(this.parent && (this.parent.isBody || this.parent.isConnected)); }
    get id() { return this.attrs.get("id") || ""; }
    hasAttribute(n) { return this.attrs.has(n); }
    getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
    setAttribute(n, v) { this.attrs.set(n, v); }
    removeAttribute(n) { this.attrs.delete(n); }
    appendChild(node) { if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1); node.parent = this; this.children.push(node); return node; }
    remove() { if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; } }
    descendants() { return this.children.flatMap((c) => [c, ...c.descendants()]); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
      if (sel === "[aria-current]") return this.descendants().filter((n) => n.attrs.has("aria-current"));
      if (sel === ".inspector-title-section h2") return this.descendants().filter((n) => n.tag === "h2" && n.parent && n.parent.classList.contains("inspector-title-section"));
      if (sel === ".inspector-title-section") return this.descendants().filter((n) => n.classList.contains("inspector-title-section"));
      if (sel === ".town-tabs") return this.descendants().filter((n) => n.classList.contains("town-tabs"));
      if (sel === "[id]") return this.descendants().filter((n) => n.attrs.has("id"));
      if (sel === ".town-tabs [aria-current]") return this.descendants().filter((n) => n.attrs.has("aria-current") && n.parent && n.parent.classList.contains("town-tabs"));
      if (sel === ".town-tabs a") return this.descendants().filter((n) => n.tag === "a" && n.parent && n.parent.classList.contains("town-tabs"));
      return [];
    }
    getBoundingClientRect() { return { bottom: 40, top: 0 }; }
    compareDocumentPosition(other) { const sibs = this.parent.children; return sibs.indexOf(other) < sibs.indexOf(this) ? 2 : 4; }
    animate(frames) { this.animations.push(frames); return {}; }
  }
  return { El };
}

test("a quick second tab switch does not re-animate the previous slide's layer and leaves no duplicate ids", () => {
  const { El } = fakeDom();
  let callback;
  const body = new El("div"); body.isBody = true;
  global.MutationObserver = class { constructor(cb) { callback = cb; } observe() {} };
  global.Node = { DOCUMENT_POSITION_PRECEDING: 2 };
  global.getComputedStyle = () => ({ position: "relative" });
  global.document = { createElement: (tag) => new El(tag) };
  try {
    const { installSectionTabSlide } = require("../js/section-tabs.js");
    const strip = new El("nav", { cls: ["town-tabs"] });
    const tabs = ["nearby", "places", "walks"].map((key) => { const a = new El("a", { tab: key }); strip.appendChild(a); return a; });
    tabs[1].setAttribute("aria-current", "page");
    body.appendChild(strip);
    const first = body.appendChild(new El("section", { id: "panel" }));
    installSectionTabSlide(body, { reducedMotion: () => false });

    // Switch 1: Places -> Nearby (the tab to its left). The old panel is replaced.
    const switchTo = (index, oldPanel, newPanel) => {
      tabs.forEach((t, i) => (i === index ? t.setAttribute("aria-current", "page") : t.removeAttribute("aria-current")));
      oldPanel.remove();
      body.appendChild(newPanel);
      callback([{ removedNodes: [oldPanel] }]);
    };
    const second = new El("section", { id: "panel" });
    switchTo(0, first, second);
    const layer1 = body.children.find((c) => c !== strip && c !== second);
    assert.ok(layer1, "the outgoing panel slides in a layer");

    // Switch 2, while layer 1 is still sliding out.
    const third = new El("section", { id: "panel" });
    switchTo(2, second, third);
    const slidIn = (node) => node.animations.filter((frames) => frames[1].opacity === 1);
    assert.equal(slidIn(layer1).length, 0, "the previous slide's layer is not slid in as if it were new content");
    assert.equal(slidIn(third).length, 1, "the new panel slides in");
    const layer2 = body.children.find((c) => c !== strip && c !== third && c !== layer1);
    assert.equal(layer2.descendants().concat(layer2).filter((n) => n.id === "panel").length, 0, "the moved outgoing panel gives up its id while it slides out");
  } finally {
    delete global.MutationObserver; delete global.Node; delete global.getComputedStyle; delete global.document;
  }
});

test("a switch between two tabs of the strip is told apart from any other screen change", () => {
  const { El } = fakeDom();
  const { isSectionTabSwitch } = require("../js/section-tabs.js");
  let title = "";
  let extra = "";
  const screen = (...tabs) => {
    const root = new El("div");
    if (title) {
      const header = root.appendChild(new El("div", { cls: ["inspector-title-section"], text: title + extra }));
      header.appendChild(new El("h2", { text: title }));
      if (extra) header.appendChild(new El("span", { text: extra }));
    }
    if (!tabs.length) return root;
    const strip = root.appendChild(new El("nav", { cls: ["town-tabs"] }));
    for (const [key, current] of tabs) strip.appendChild(new El("a", { tab: key, current }));
    return root;
  };
  const places = () => screen(["places", true], ["nearby", false]);
  const nearby = () => screen(["places", false], ["nearby", true]);
  assert.equal(isSectionTabSwitch(places(), nearby()), true);
  assert.equal(isSectionTabSwitch(places(), places()), true, "the strip already marks the new tab (the content slide ran first): still no whole-panel slide");
  assert.equal(isSectionTabSwitch(places(), screen()), false, "the new screen has no strip");
  assert.equal(isSectionTabSwitch(screen(), nearby()), false, "the old screen has no strip");
  assert.equal(isSectionTabSwitch(null, nearby()), false);
  title = " Loughton ";
  const a = places();
  title = "Loughton";
  assert.equal(isSectionTabSwitch(a, nearby()), true, "same place title, different tab");
  title = "Epping Forest Finds";
  const forest = places();
  title = "Loughton";
  assert.equal(isSectionTabSwitch(nearby(), forest), false, "different title, different tab: a screen change");
  title = "Epping Forest Finds";
  const forest2 = places();
  title = "Loughton";
  assert.equal(isSectionTabSwitch(forest2, places()), false, "same tab, different place title: a screen change");
  title = "Epping Forest Finds";
  extra = "5 min";
  const forestNearby = nearby();
  extra = "";
  assert.equal(isSectionTabSwitch(forest, forestNearby), true, "extra chip text in the header does not make it another place");
  assert.equal(isSectionTabSwitch(forestNearby, forest), true, "and the other way round");
  // The app's header sits outside the screen, so it passes both titles itself.
  assert.equal(isSectionTabSwitch(screen(["places", true]), screen(["places", true]), { before: "Epping Forest Finds", after: "Loughton" }), false, "the Places list to a town: a screen change");
  assert.equal(isSectionTabSwitch(screen(["places", true]), screen(["nearby", true]), { before: "Loughton ", after: "Loughton" }), true, "a tab of the same place");
});

test("forest Places to Nearby is a tab switch under the one shared header title, and town to forest is not", () => {
  const { El } = fakeDom();
  const { isSectionTabSwitch } = require("../js/section-tabs.js");
  const screen = (current, hrefs, scope = "") => {
    const root = new El("div");
    const strip = root.appendChild(new El("nav", { cls: ["town-tabs"], scope }));
    hrefs.forEach((href, i) => strip.appendChild(new El("a", { tab: ["nearby", "places", "walks"][i], current: i === current, href })));
    return root;
  };
  const forest = (current) => screen(current, ["/nearby", "/places/", "/walks"], "forest");
  const town = (current) => screen(current, ["/places/loughton/nearby/", "/places/loughton/", "/places/loughton/walks/"]);
  const titles = { before: "Epping Forest Finds", after: "Epping Forest Finds" };
  assert.equal(isSectionTabSwitch(forest(0), forest(1), titles), true, "same forest strip, same header title");
  assert.equal(isSectionTabSwitch(town(0), forest(0), { before: "Loughton", after: "Epping Forest Finds" }), false, "town to forest is a screen change");
  assert.equal(isSectionTabSwitch(town(0), forest(0), { before: "Same", after: "Same" }), false, "different strips are different places even with equal titles");
  assert.equal(isSectionTabSwitch(town(0), town(1), { before: "Loughton", after: "Loughton" }), true);
  assert.equal(isSectionTabSwitch(town(0), town(0), { before: "Loughton", after: "Pubs in Loughton" }), false, "a town's About page to its category page share the strip but are separate screens");
});

test("the selected-state bar slides from the old tab's box to the new tab's box, keeping its inset", () => {
  const { barGeometry, barSlideKeyframes } = require("../js/section-tabs.js");
  const stripRect = { left: 10, width: 300 };
  const oldBar = barGeometry(stripRect, { left: 10, width: 100 }, 16);
  assert.deepEqual(oldBar, { left: 16, width: 68 });
  // New tab spans 110..210 (strip x 100..200): the bar starts 84px to the left of its own place and ends at its inset.
  assert.deepEqual(barSlideKeyframes(oldBar, stripRect, { left: 110, width: 100 }, 16), [{ left: "-84px", right: "116px" }, { left: "16px", right: "16px" }]);
});
