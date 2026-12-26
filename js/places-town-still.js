// Epping Forest Finds — the still picture of a town, there from the page's first paint (spec/spec-data-rendering.md, "A town's still picture").
//
// A blocking script in app.html's <head>. A page of a town that the 3D map (js/places-map.js) is going to raise has the picture of that town
// up as soon as the page has a place for it, long before the app's own scripts have run. js/places-map.js takes it over from here, and uses
// the same numbers and the same sums for every town's picture after it. Nothing here may need anything of the app: only js/theme.js is there.

// stills:start (written by scripts/render-places-map-stills.js; do not edit)
// width, height, and in that the town: left, top, right, bottom, the top of its land; the tones by day and at night
const PLACES_TOWN_STILLS = {
  "loughton": {"phone":[502,464,48.3,48.8,453.7,415.4,69.6,"#dae3c9","#3b4a59"],"wide":[1316,1154,127.5,127.5,1188.5,1026.5,179.4,"#dbe4cc","#364452"]},
  "epping": {"phone":[546,483,52.7,53.3,493.3,430.5,84.5,"#dbe3cd","#364351"],"wide":[1316,1154,127,127.7,1189,1026.3,203.7,"#dfe7d2","#323f4b"]},
  "buckhurst-hill": {"phone":[566,500,54.5,55.1,511.5,444.9,98.7,"#d6dfc6","#3a4958"],"wide":[1316,1168,127,127.5,1189,1040.5,257.6,"#dbe4cd","#354350"]},
  "theydon-bois": {"phone":[608,489,59,58.5,549,430.4,84.6,"#dbe4cb","#3a4857"],"wide":[1316,1038,127,127.5,1189,910.5,183.3,"#dee6cf","#374452"]},
  "chingford": {"phone":[380,441,36.8,36.9,343.2,404.4,58.6,"#d9e0c8","#3b4a59"],"wide":[1036,1158,100.6,100,935.4,1058,178.3,"#dde4cd","#384553"]},
  "woodford": {"phone":[360,438,34.8,34.7,325.2,403.5,57.5,"#d8e0c8","#3b4a59"],"wide":[980,1148,95,95.1,885,1052.9,155.7,"#dee5cd","#384653"]},
  "wanstead": {"phone":[616,482,60,59.7,556,422.6,88.4,"#dbe3c8","#3c4b59"],"wide":[1316,1030,127,127.5,1189,902.5,190.1,"#dce4cb","#384653"]},
  "leytonstone": {"phone":[296,430,29,28.8,267,401.5,55.5,"#dae1c8","#3b4958"],"wide":[820,1116,79.7,79,740.3,1037,149.2,"#dce4cc","#364350"]},
  "walthamstow": {"phone":[570,479,54.8,55,515.2,423.5,77.5,"#e0e6cc","#3d4c5b"],"wide":[1316,1078,127.5,127.3,1188.5,950.7,178.7,"#dfe7cd","#384654"]},
  "leyton": {"phone":[592,490,57.2,57.1,534.8,432.5,86.5,"#dfe5cc","#3c4a59"],"wide":[1316,1074,127.1,127.6,1188.9,946.4,193.1,"#e1e8d0","#384552"]},
  "waltham-abbey": {"phone":[484,457,47,46.6,437,410.4,64.6,"#dde5cd","#374553"],"wide":[1216,1182,117.3,117.6,1098.7,1064.4,165.2,"#dde6d0","#33404d"]},
  "high-beach": {"phone":[412,439,40.2,40,371.8,399.4,53.6,"#dee6cd","#3a4957"],"wide":[1070,1141,103.6,103.8,966.4,1037.4,139.6,"#dee6cf","#364451"]},
};
// stills:end

// The share of the clear part of the map that a raised town takes, and the room above its land for pins, in pixels and as the most of the
// height, as the engine frames it (`frame` and `PINS`, places-map/src/map.js).
const PLACES_TOWN_STILL_FILLS = [0.95, 0.94];
const PLACES_TOWN_STILL_PINS = [43, 0.17];
// The height of the screens that the pictures were drawn on (`TOWNS`, scripts/render-places-map-stills.js).
const PLACES_TOWN_STILL_DRAWN = { phone: 844 * 1.4, wide: 800 * 1.3 };
const PLACES_MAP_SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render/i;

// WebGL2 on real hardware, and a reader who has not asked to save data.
function placesMapCanDraw() {
  if (navigator.connection && navigator.connection.saveData) return false;
  if (window.__placesMap3dForce === true) return true;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl && gl.getExtension("WEBGL_debug_renderer_info");
    const ok = Boolean(gl) && !PLACES_MAP_SOFTWARE_RENDERER.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    const lose = gl && gl.getExtension("WEBGL_lose_context");
    if (lose) lose.loseContext();
    return ok;
  } catch { return false; }
}
// The town that an address is a page of, if that has it raised: not for its walks or trails, which are lines on the 2D map.
function placesTownStillAddress(pathname) {
  const [, slug, part] = /^\/places\/([a-z0-9-]+)\/(?:([a-z0-9-]+)\/?)?$/.exec(pathname) || [];
  return slug && PLACES_TOWN_STILLS[slug] && !/^(walks|waymarked[-_]trails)$/.test(part) ? slug : null;
}
const placesTownStillDark = () => Boolean(window.ForestFindsTheme) && window.ForestFindsTheme.resolved() === "dark";
const placesTownStillSrc = (slug, kind) => `./data/places-map/still/town-${slug}-${kind}-${placesTownStillDark() ? "dark" : "light"}.webp`;
// How deep the land of a town looks for its width where it is so wide (a share of the screen's height): the wider, the nearer the camera is, and
// the more the land draws together towards the back. It is known for the two screens that the pictures were drawn for.
function placesTownStillDepth(slug, wide) {
  const [[a, deepA], [b, deepB]] = Object.entries(PLACES_TOWN_STILL_DRAWN).map(([kind, tall]) => { const [,, x0,, x1, y1, land] = PLACES_TOWN_STILLS[slug][kind]; return [(x1 - x0) / tall, (y1 - land) / (x1 - x0)]; });
  return deepA + ((deepB - deepA) * (wide - a)) / (b - a);
}
// A town by itself fills the width or the height of the clear part of the map (`area`), whichever it comes to first. `land`: where its land is,
// across and down.
function placesTownStillBox(slug, stage, area) {
  const kind = stage.width < 800 ? "phone" : "wide";
  const [w, h, x0,, x1, y1, land] = PLACES_TOWN_STILLS[slug][kind];
  // Its tallest building has room to grow under a mouse, which a finger does not need: a phone's picture tells how high it stands there.
  const [,, a0, aTop, a1,, aLand] = PLACES_TOWN_STILLS[slug][window.matchMedia("(hover: hover) and (pointer: fine)").matches ? "wide" : "phone"];
  const top = land - ((aLand - aTop) / (a1 - a0)) * (x1 - x0);
  const pins = Math.min(PLACES_TOWN_STILL_PINS[0], area.h * PLACES_TOWN_STILL_PINS[1]);
  const tall = area.h * PLACES_TOWN_STILL_FILLS[1];
  // `k` across, and `d` down
  let [k, d] = [0, 0];
  let lean = 1;
  for (let i = 0; i < 4; i += 1) {
    k = Math.min((area.w * PLACES_TOWN_STILL_FILLS[0]) / (x1 - x0), tall / (y1 - top) / lean, (tall - pins) / (y1 - land) / lean);
    lean = (placesTownStillDepth(slug, (k * (x1 - x0)) / stage.height) * (x1 - x0)) / (y1 - land);
    d = k * lean;
  }
  const head = Math.min(top * d, land * d - pins);
  return { kind, x: area.x + area.w / 2 - ((x0 + x1) / 2) * k, y: area.y + area.h / 2 - (head + y1 * d) / 2, w: w * k, h: h * d, area, land: [x0 * k, land * d, x1 * k, y1 * d] };
}

// The picture that is up before the app: { el, sharp, src, slug, and where it is }, until js/places-map.js has it (placesTownStillTake).
let placesTownStill = null;
let placesTownStillOver = false;
function placesTownStillTake() {
  const still = placesTownStill;
  placesTownStill = null;
  placesTownStillOver = true;
  return still;
}
// The page has the map and its panel, which stands from the start where it is going to stay: the town goes in the part that it leaves clear.
function placesTownStillUp(slug, sharp) {
  const el = document.getElementById("placesMapStage");
  const stage = el.getBoundingClientRect();
  const panel = document.getElementById("inspector").getBoundingClientRect();
  // The larger of what is left beside the panel and above it, as the app has it (bestVisibleCanvasRect, js/app.js).
  const beside = (panel.left - stage.left) * stage.height > stage.width * (panel.top - stage.top);
  const across = beside ? panel.left - stage.left : stage.width;
  const down = beside ? stage.height : panel.top - stage.top;
  const probe = el.appendChild(document.createElement("div"));
  probe.style.height = "var(--safe-top)";
  const safe = probe.getBoundingClientRect().height;
  probe.remove();
  const area = { x: 8, y: safe + 8, w: Math.max(80, across - 16), h: Math.max(80, down - safe - 16) };
  const box = placesTownStillBox(slug, stage, area);
  const picture = Object.assign(document.createElement("div"), { className: "places-map-still-picture" });
  for (const [side, value] of [["left", box.x], ["top", box.y], ["width", box.w], ["height", box.h]]) picture.style[side] = `${value}px`;
  const src = placesTownStillSrc(slug, box.kind);
  if (sharp.getAttribute("src") !== src) sharp.src = src;
  picture.append(sharp);
  const still = Object.assign(document.createElement("div"), { className: "places-map-still is-up" });
  still.setAttribute("aria-hidden", "true");
  still.style.backgroundColor = PLACES_TOWN_STILLS[slug][box.kind][placesTownStillDark() ? 8 : 7];
  still.append(picture);
  el.prepend(still);
  el.dataset.mode = "still";
  placesTownStill = { el: still, sharp, src, slug, ...box };
}

(function () {
  if (typeof document === "undefined" || typeof MutationObserver !== "function" || !document.documentElement) return;
  const slug = placesTownStillAddress(window.location.pathname);
  let forest = false;
  try {
    // Walks or trails are chosen, which the app may have on the 2D map, or 3D view is off in Settings (js/tilt.js).
    if (!slug || /[?&]show=[^&]*(walks|waymarked)/.test(window.location.search) || localStorage.getItem("ff-3d-off-v1") === "1") return;
    forest = sessionStorage.getItem("ff-from-forest") !== null;
  } catch { return; }
  // It is asked for at once, but with no hurry over the stylesheets that the first paint waits for.
  const begin = () => {
    const sharp = Object.assign(new Image(), { alt: "", draggable: false, decoding: "sync", src: placesTownStillSrc(slug, window.innerWidth < 800 ? "phone" : "wide") });
    const there = () => !placesTownStillOver && document.getElementById("inspector") && (placesTownStillUp(slug, sharp), true);
    if (placesTownStillOver || there()) return;
    const parsed = new MutationObserver(() => { if (placesTownStillOver || there()) parsed.disconnect(); });
    parsed.observe(document.documentElement, { childList: true, subtree: true });
  };
  // The homepage had its own 3D forest up, so there is nothing to find out about the device. Otherwise that takes a moment, which the first
  // paint does not wait for.
  if (forest && !(navigator.connection && navigator.connection.saveData)) begin();
  else requestAnimationFrame(() => setTimeout(() => { if (!placesTownStillOver && placesMapCanDraw()) begin(); }));
})();
