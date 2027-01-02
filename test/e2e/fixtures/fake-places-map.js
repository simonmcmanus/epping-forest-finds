// Draws nothing but its own canvas. A click on it is a tap on Loughton in the forest, and on its trees in the town.
// With window.__fake3dRefuse the engine cannot be made at all. With window.__fake3dHold nothing is ready until __fake3d.finish(). The screen named in window.__fake3dFails cannot be made.
module.exports = `window.PlacesMap3d = { create: async (host) => {
  if (window.__fake3dRefuse) throw new Error("this device cannot make it");
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;background:#3d6b45";
  host.stage.appendChild(canvas);
  let made;
  const making = new Promise((done) => { made = done; });
  let ready = !window.__fake3dHold;
  const fake = window.__fake3d = { calls: [], hides: [], trains: [], buses: [], host, monuments: [], hit: null, tapped: null, finish() { ready = true; made(true); } };
  let town = null;
  // With fake.coming the picture is on its way in and does not cover yet. With window.__fake3dOnly only screens that begin so are made.
  const show = (on) => { canvas.style.pointerEvents = on ? "auto" : "none"; canvas.style.opacity = on ? "1" : "0"; map.covering = on && !fake.coming; };
  canvas.addEventListener("click", () => (town ? host.onOpen({ slug: town, ...fake.tapped }) : host.onTown("loughton", { x: 1, y: 1 })));
  const map = {
    covering: false,
    slugs: loadedTowns().map((town) => town.slug),
    has: (part) => part !== window.__fake3dFails && (ready || Boolean(window.__fake3dOnly && part.startsWith(window.__fake3dOnly))),
    prepare: (part) => part === window.__fake3dFails ? Promise.reject(new Error("a file did not come")) : (ready ? Promise.resolve(true) : making),
    monuments: () => fake.monuments,
    async open({ animate }) { fake.calls.push("open:" + animate); town = null; show(true); return true; },
    async enter(where) { fake.calls.push("enter:" + where.slug); town = where.slug; show(true); return true; },
    async drop({ link }) { fake.calls.push("drop:" + (link || "")); town = null; show(false); return true; },
    async visit({ links, cow }) { fake.calls.push("visit:" + (cow || links[0])); show(true); return true; },
    async leave() { fake.calls.push("leave"); town = null; show(true); return true; },
    async hide(options) { fake.calls.push("hide"); fake.hides.push(options); town = null; show(false); return true; },
    home() { fake.calls.push("home"); return true; },
    choose() {},
    place: () => [180, 160], cow: () => null, nearer: () => false, hop() {},
    flat: (places) => Float64Array.from(places.flat()), spread: (at, out) => out.fill(160), ahead: null,
    lens: { key: "here", scale: 8, lean: 0.7, nearer: 10, at: [0, 0], moving: false, spread: (at, out) => out.fill(160) },
    springs: (slugs) => slugs.map(() => ({ at: [180, 160], up: true })),
    live(list) { fake.trains.push(list.map((train) => train.station)); },
    buses(list) { fake.buses.push(list.map((bus) => bus.line)); },
    hit: () => fake.hit,
    hover() {}, point() {}, mapDrawn() {}, fresh() {}, resize() {},
    destroy() { fake.calls.push("destroy"); canvas.remove(); },
  };
  return map;
} };`;
