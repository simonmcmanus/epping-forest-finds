// Epping Forest Finds — the still picture of a town, there from the page's first paint (spec/spec-data-rendering.md, "A town's still picture").
//
// A blocking script in app.html's <head>. A page of a town that the 3D map (js/places-map.js) is going to raise has the picture of that town
// up as soon as the page has a place for it, long before the app's own scripts have run. js/places-map.js takes it over from here, and uses
// the same numbers and the same sums for every town's picture after it. Nothing here may need anything of the app: only js/theme.js is there.

// stills:start (written by scripts/render-places-map-stills.js; do not edit)
// width, height, and in that the town: left, top, right, bottom, the top of its land; the tones by day and at night.
// lean: its depth and its tallest building as shares of its width, as a phone sees it.
// finger, mouse: its width as a share of the screen's height, and its depth and its tallest building as shares of its width, on four screens
const PLACES_TOWN_STILLS = {
  "loughton": {"phone":[604,554,58.3,58.2,545.7,496,83,"#dae3c9","#3b4b59",216.1,180.5,315.7,344.7],"wide":[1316,1154,127.5,127.5,1188.5,1026.5,179.4,"#dbe5cc","#364452"],"finger":[[0.322,0.8552,0.0514],[0.4201,0.8457,0.0511],[0.8805,0.8098,0.0494]],"mouse":[[0.322,0.8552,0.0514],[0.7471,0.8212,0.0498],[1.0767,0.7943,0.0487],[1.101,0.7925,0.0486]],"lean":[0.8573,0.0503]},
  "epping": {"phone":[654,578,63.3,63.3,590.7,514.3,100.7,"#dce4ce","#364351",245.9,129.1,316.2,143.3],"wide":[1316,1154,127,127.7,1189,1026.3,203.7,"#dfe7d2","#323f4b"],"finger":[[0.322,0.7865,0.0707],[0.4201,0.784,0.071],[0.8805,0.777,0.0715]],"mouse":[[0.322,0.7865,0.0707],[0.7471,0.7795,0.0714],[1.0767,0.7737,0.0716],[1.0959,0.7734,0.0716]],"lean":[0.7934,0.07]},
  "buckhurst-hill": {"phone":[682,600,65.7,66,616.3,534,118.5,"#d6dfc6","#3a4958",177.4,100,276.2,119.5],"wide":[1316,1168,127,127.5,1189,1040.5,257.6,"#dbe4cd","#354350"],"finger":[[0.322,0.7605,0.0952],[0.4201,0.7563,0.0954],[0.8805,0.7395,0.0954]],"mouse":[[0.322,0.7605,0.0952],[0.7471,0.7453,0.1105],[1.073,0.7357,0.1247],[1.0762,0.7357,0.1248]],"lean":[0.7607,0.0942]},
  "theydon-bois": {"phone":[728,584,70.7,70.2,657.3,513.6,101.4,"#dce4cc","#3a4857",269,147.7,327.6,159.6],"wide":[1316,1038,127,127.5,1189,910.5,183.3,"#dee6cf","#374452"],"finger":[[0.322,0.7097,0.0532],[0.4201,0.7052,0.0532],[0.8805,0.6899,0.0527]],"mouse":[[0.322,0.7097,0.0532],[0.7471,0.6953,0.0527],[1.0767,0.683,0.0525],[1.2699,0.6771,0.0522]],"lean":[0.7104,0.0524]},
  "chingford": {"phone":[456,527,44.2,44.1,411.8,483,70,"#dae1c9","#3c4a5a",65.8,53,316.4,191.4],"wide":[1036,1158,100.6,100,935.4,1058,178.3,"#dde4cd","#384553"],"finger":[[0.322,1.1223,0.0704],[0.4201,1.1063,0.0698],[0.828,1.0463,0.0667]],"mouse":[[0.322,1.1223,0.0859],[0.7471,1.0612,0.0931],[0.8047,1.0535,0.0938],[0.8074,1.0532,0.0938]],"lean":[1.1376,0.0693]},
  "woodford": {"phone":[432,524,41.8,41.6,390.2,482,69,"#d9e1c8","#3b4a59",143.4,92.9,204,273.4],"wide":[980,1148,95,95.1,885,1052.9,155.7,"#dee5cd","#384653"],"finger":[[0.322,1.182,0.0786],[0.4201,1.1695,0.0783],[0.7602,1.1356,0.0768]],"mouse":[[0.322,1.182,0.0786],[0.7471,1.1369,0.0768],[0.7616,1.1354,0.0768],[0.7641,1.1352,0.0768]],"lean":[1.1998,0.0775]},
  "wanstead": {"phone":[730,572,70.6,71.1,659.4,501.7,105.3,"#dbe3c8","#3c4b59",276.2,145.4,442.8,197.4],"wide":[1316,1030,127,127.5,1189,902.5,190.1,"#dce4cb","#384653"],"finger":[[0.322,0.6747,0.0577],[0.4201,0.6733,0.058],[0.8805,0.6713,0.0587]],"mouse":[[0.322,0.6747,0.0577],[0.7471,0.6729,0.0584],[1.0767,0.6707,0.059],[1.2697,0.6701,0.0592]],"lean":[0.6786,0.0576]},
  "leytonstone": {"phone":[354,513,34.1,33.9,319.9,479.1,65.9,"#dbe2c8","#3b4958",137.8,118.2,189.6,128.8],"wide":[820,1116,79.7,79,740.3,1037,149.2,"#dde4cc","#364350"],"finger":[[0.322,1.4305,0.1116],[0.4201,1.413,0.1107],[0.6356,1.3439,0.1062]],"mouse":[[0.322,1.4305,0.1116],[0.6346,1.3442,0.1062],[0.6369,1.3435,0.1062],[0.6391,1.3428,0.1061]],"lean":[1.4623,0.1103]},
  "walthamstow": {"phone":[684,572,65.9,65.9,618.1,506,93,"#e0e7cc","#3d4c5b",73,145.3,459.1,248.3],"wide":[1316,1078,127.5,127.3,1188.5,950.7,178.7,"#dfe7cd","#384654"],"finger":[[0.322,0.754,0.0491],[0.4201,0.7493,0.0491],[0.8805,0.7337,0.0485]],"mouse":[[0.322,0.7513,0.0489],[0.7471,0.7394,0.0486],[1.0767,0.7256,0.0483],[1.2041,0.721,0.0481]],"lean":[0.7597,0.0484]},
  "leyton": {"phone":[708,586,68.2,68.5,639.8,517.2,103.8,"#dfe6cc","#3c4a59",390.3,208.5,588.1,284.3],"wide":[1316,1074,127.1,127.6,1188.9,946.4,193.1,"#e1e8d0","#384552"],"finger":[[0.322,0.7256,0.0615],[0.4201,0.7236,0.0617],[0.8805,0.7167,0.0621]],"mouse":[[0.322,0.7256,0.0615],[0.7471,0.7218,0.0621],[1.0767,0.7066,0.0615],[1.2178,0.6994,0.0611]],"lean":[0.7317,0.061]},
  "waltham-abbey": {"phone":[574,545,55.3,55.6,518.7,489.8,77.2,"#dde5cd","#374553",133.3,289.2,242.7,331.3],"wide":[1216,1182,117.3,117.6,1098.7,1064.4,165.2,"#dde6d0","#33404d"],"finger":[[0.322,0.8864,0.0461],[0.4201,0.8912,0.0466],[0.8805,0.9172,0.0484]],"mouse":[[0.322,0.8864,0.0461],[0.7471,0.9127,0.0479],[0.9551,0.9167,0.0486],[0.9596,0.9165,0.0486]],"lean":[0.9042,0.0459]},
  "high-beach": {"phone":[490,523,47.2,47,442.8,475.7,63.3,"#dfe6cd","#3a4957",268.2,84.3,320,262.3],"wide":[1070,1141,103.6,103.8,966.4,1037.4,139.6,"#dee6cf","#364451"],"finger":[[0.322,1.0427,0.0411],[0.4201,1.0411,0.0413],[0.8336,1.0427,0.0415]],"mouse":[[0.322,1.0427,0.0411],[0.7471,1.0439,0.0414],[0.8405,1.0417,0.0415],[0.8521,1.0401,0.0416]],"lean":[1.0583,0.0406]},
};
// stills:end

// The share of the clear part of the map that a raised town takes, and the room above its land for pins, in pixels and as the most of the
// height, as the engine frames it (`frame` and `PINS`, places-map/src/map.js).
// A phone, narrower than `under`, has it closer, with its painted buildings within `painted` of that part.
const PLACES_TOWN_STILL_FILLS = [0.95, 0.94];
const PLACES_TOWN_STILL_PHONE = { under: 600, fills: [1.14, 1.12], painted: [0.96, 0.96], head: 0.03 };
const PLACES_TOWN_STILL_PINS = [43, 0.17];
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
// How deep the land of a town looks, and how high its tallest building stands over it, both for its width, where it is so wide (a share of the
// screen's height): the wider, the nearer the camera is, and the more the land draws together towards the back. It was measured on a few screens.
function placesTownStillLean(slug, wide) {
  const { finger, mouse } = PLACES_TOWN_STILLS[slug];
  // Under a mouse the building has room to grow.
  const rows = window.matchMedia("(hover: hover) and (pointer: fine)").matches ? mouse : finger;
  const next = Math.max(1, rows.findIndex(([at], i) => at >= wide || i === rows.length - 1));
  const [[a, ...from], [b, ...to]] = [rows[next - 1], rows[next]];
  return from.map((v, i) => v + ((to[i] - v) * (wide - a)) / (b - a || 1));
}
// A town by itself fills the width or the height of the clear part of the map (`area`), whichever it comes to first. `land`: where its land is,
// across and down.
function placesTownStillBox(slug, stage, area) {
  const kind = stage.width < 800 ? "phone" : "wide";
  const [w, h, x0, top, x1, y1, land] = PLACES_TOWN_STILLS[slug][kind];
  const pins = Math.min(PLACES_TOWN_STILL_PINS[0], area.h * PLACES_TOWN_STILL_PINS[1]);
  const close = stage.width < PLACES_TOWN_STILL_PHONE.under;
  const fills = close ? PLACES_TOWN_STILL_PHONE.fills : PLACES_TOWN_STILL_FILLS;
  const tall = area.h * fills[1];
  let most = area.w * fills[0];
  // The painted buildings of it, for a phone: left, top, right, bottom in the picture. A town with none has no such numbers.
  const painted = close ? PLACES_TOWN_STILLS[slug][kind].slice(9) : [];
  const [across, down] = PLACES_TOWN_STILL_PHONE.painted;
  if (painted.length) most = Math.min(most, (area.w * across * (x1 - x0)) / (painted[2] - painted[0]));
  let [wide, deep, over] = [most, 0, 0];
  for (let i = 0; i < 4; i += 1) {
    // A phone has the town so close that it says for itself how it leans there.
    [deep, over] = close ? PLACES_TOWN_STILLS[slug].lean : placesTownStillLean(slug, wide / stage.height);
    wide = Math.min(most, tall / (deep + over), (tall - pins) / deep);
  }
  // `k` across, and `d` down
  const k = wide / (x1 - x0);
  const d = (wide * deep) / (y1 - land);
  const head = land * d - Math.max(over * wide, pins);
  let [x, y] = [area.x + area.w / 2 - ((x0 + x1) / 2) * k, area.y + area.h / 2 - (head + y1 * d) / 2];
  if (painted.length) {
    // moved as far as it takes to have them all in
    const within = (at, from, to, start, long, share) => {
      const spare = (long * (1 - share)) / 2;
      const [least, high] = [start + spare - from, start + long - spare - to];
      return least > high ? (least + high) / 2 : Math.min(high, Math.max(least, at));
    };
    x = within(x, painted[0] * k, painted[2] * k, area.x, area.w, across);
    y = within(y, painted[1] * d, painted[3] * d, area.y, area.h, down);
  }
  // The room for pins at its top stays in the part.
  if (close) y = Math.max(y, area.y + area.h * PLACES_TOWN_STILL_PHONE.head - head);
  return { kind, x, y, w: w * k, h: h * d, area, land: [x0 * k, land * d, x1 * k, y1 * d] };
}

// An arrival from the homepage's 3D forest (css/map-ui.css): the page is not painted until the town's picture can be, so that the browser keeps
// the homepage on the screen, and then the panel slides in, once. The wait ends by itself, so nothing that fails leaves the page hidden.
const PLACES_ARRIVAL_MS = 600;
let placesArrival = null;
function placesArrivalWait() {
  const root = document.documentElement;
  placesArrival = { timer: setTimeout(placesArrivalShow, PLACES_ARRIVAL_MS), side: "", decoded: false, placed: false };
  root.dataset.arrival = "wait";
  root.addEventListener("animationend", (event) => { if (event.animationName.startsWith("places-arrive")) delete root.dataset.arrival; });
}
function placesArrivalShow() {
  if (!placesArrival) return;
  clearTimeout(placesArrival.timer);
  const { side } = placesArrival;
  placesArrival = null;
  // With no panel to be seen yet there is nothing to slide.
  if (side) document.documentElement.dataset.arrival = side;
  else delete document.documentElement.dataset.arrival;
}
function placesArrivalReady(what) {
  if (!placesArrival) return;
  placesArrival[what] = true;
  if (placesArrival.decoded && placesArrival.placed) placesArrivalShow();
}
// The picture that the homepage left for this page, as data, or null.
function placesTownStillLeft(src) {
  try {
    const left = JSON.parse(sessionStorage.getItem("ff-from-forest-still"));
    return left && left.src === src.replace(/^\.\//, "") && String(left.data).startsWith("data:image/") ? left.data : null;
  } catch { return null; }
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
  if (sharp.dataset.still !== src) Object.assign(sharp, { src }).dataset.still = src;
  picture.append(sharp);
  const still = Object.assign(document.createElement("div"), { className: "places-map-still is-up" });
  still.setAttribute("aria-hidden", "true");
  still.style.backgroundColor = PLACES_TOWN_STILLS[slug][box.kind][placesTownStillDark() ? 8 : 7];
  still.append(picture);
  el.prepend(still);
  el.dataset.mode = "still";
  placesTownStill = { el: still, sharp, src, slug, ...box };
  if (!placesArrival) return;
  // The panel is measured where it rests, before anything slides: it and its bar come from its side, or from below.
  const bar = document.querySelector(".inspector-actions");
  const edge = beside ? window.innerWidth - Math.min(panel.left, bar ? bar.getBoundingClientRect().left : panel.left) : window.innerHeight - panel.top;
  document.documentElement.style.setProperty("--arrival-distance", `${Math.ceil(edge)}px`);
  placesArrival.side = beside ? "side" : "below";
  placesArrivalReady("placed");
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
  // It is asked for at once and before other pictures, though not before the stylesheets that the first paint waits for: so it is there with it.
  const begin = () => {
    const src = placesTownStillSrc(slug, window.innerWidth < 800 ? "phone" : "wide");
    const sharp = Object.assign(new Image(), { alt: "", draggable: false, decoding: "sync", fetchPriority: "high", src: (forest && placesTownStillLeft(src)) || src });
    sharp.dataset.still = src;
    if (placesArrival) {
      const decoded = () => placesArrivalReady("decoded");
      sharp.decode().then(decoded, decoded);
    }
    const there = () => !placesTownStillOver && document.getElementById("inspector") && (placesTownStillUp(slug, sharp), true);
    if (placesTownStillOver || there()) return;
    const parsed = new MutationObserver(() => { if (placesTownStillOver || there()) parsed.disconnect(); });
    parsed.observe(document.documentElement, { childList: true, subtree: true });
  };
  // The homepage had its own 3D forest up, so there is nothing to find out about the device. Otherwise that takes a moment, which the first
  // paint does not wait for.
  if (forest && !(navigator.connection && navigator.connection.saveData)) {
    placesArrivalWait();
    begin();
  }
  else requestAnimationFrame(() => setTimeout(() => { if (!placesTownStillOver && placesMapCanDraw()) begin(); }));
})();
